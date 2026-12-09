// Ключи шифрования: ключ восстановления (секретное хранилище + резервная копия ключей на сервере),
// а также выгрузка ключей чатов в файл и загрузка из файла — в формате Element.
import type { MatrixClient } from "matrix-js-sdk";
import { isThisDeviceVerified, withRecoveryKey } from "./matrix";
import { decryptKeyExport, encryptKeyExport } from "./megolmExport";
import { saveFile } from "./downloads";
import { tr } from "./i18n";

export interface KeyStatus {
  /** этот сеанс подтверждён (подписан кросс-подписью) */
  verified: boolean;
  /** на аккаунте есть ключ восстановления (секретное хранилище) */
  hasRecovery: boolean;
  /** резервная копия ключей на сервере: версия или null */
  backupVersion: string | null;
  /** этот сеанс сохраняет новые ключи в резервную копию */
  backupActive: boolean;
  /** можно создать новый ключ восстановления с этого сеанса */
  canSetUp: boolean;
}

const cryptoOf = (client: MatrixClient) => {
  const c = client.getCrypto();
  if (!c) throw new Error(tr("Шифрование не инициализировано"));
  return c;
};

export async function keyStatus(client: MatrixClient): Promise<KeyStatus> {
  const crypto = cryptoOf(client);
  const [verified, defaultKey, backup, active, xs] = await Promise.all([
    isThisDeviceVerified(client),
    client.secretStorage.getDefaultKeyId(),
    crypto.getKeyBackupInfo().catch(() => null),
    crypto.getActiveSessionBackupVersion().catch(() => null),
    crypto.getCrossSigningStatus(),
  ]);
  const local = xs.privateKeysCachedLocally;
  const haveXs = !!(local.masterKey && local.selfSigningKey && local.userSigningKey);
  return {
    verified,
    hasRecovery: !!defaultKey,
    backupVersion: backup?.version ?? null,
    backupActive: !!active,
    // новый ключ можно создать, если кросс-подписи ещё нет вовсе или её ключи есть на этом устройстве —
    // иначе новое хранилище осталось бы без них и другие сеансы перестали бы подтверждаться
    canSetUp: !xs.publicKeysOnDevice || haveXs,
  };
}

/** Повтор запроса с паролем аккаунта, если сервер требует подтверждения (загрузка ключей кросс-подписи). */
function withPassword(client: MatrixClient, askPassword: () => Promise<string | null>) {
  return async (makeRequest: (auth: Record<string, unknown> | null) => Promise<unknown>) => {
    try {
      await makeRequest(null);
    } catch (e) {
      const err = e as { httpStatus?: number; data?: { session?: string; flows?: Array<{ stages: string[] }> } };
      if (err.httpStatus !== 401 || !err.data?.flows) throw e;
      if (!err.data.flows.some((f) => f.stages.length === 1 && f.stages[0] === "m.login.password"))
        throw new Error(tr("Сервер требует подтверждения входа, которое приложение пока не умеет. Настройте ключ в Element"));
      const password = await askPassword();
      if (!password) throw new Error(tr("Отменено"));
      await makeRequest({
        type: "m.login.password",
        identifier: { type: "m.id.user", user: client.getSafeUserId() },
        password,
        session: err.data.session,
      });
    }
  };
}

/**
 * Создать ключ восстановления (или заменить старый): секретное хранилище, кросс-подпись и резервная копия
 * ключей на сервере. Возвращает ключ — показать пользователю один раз.
 */
export async function setUpRecovery(client: MatrixClient, askPassword: () => Promise<string | null>): Promise<string> {
  const crypto = cryptoOf(client);
  const st = await keyStatus(client);
  if (!st.canSetUp) throw new Error(tr("Сначала подтвердите этот сеанс — с другого устройства или старым ключом восстановления"));

  if (!(await crypto.isCrossSigningReady()))
    await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: withPassword(client, askPassword) as never });

  const generated = await crypto.createRecoveryKeyFromPassphrase();
  // резервную копию оставляем прежнюю, если её ключ есть на этом устройстве; иначе заводим новую
  const haveBackupKey = !!(await crypto.getSessionBackupPrivateKey().catch(() => null));
  await withRecoveryKey(generated.privateKey, () =>
    crypto.bootstrapSecretStorage({
      createSecretStorageKey: async () => generated,
      setupNewSecretStorage: true,
      setupNewKeyBackup: !haveBackupKey,
    }),
  );
  await crypto.checkKeyBackupAndEnable();
  return generated.encodedPrivateKey!;
}

/** Выгрузить ключи всех чатов в файл, зашифрованный паролем. Возвращает число ключей (null — отменили). */
export async function exportKeys(client: MatrixClient, password: string): Promise<number | null> {
  const json = await cryptoOf(client).exportRoomKeysAsJson();
  const count = (JSON.parse(json) as unknown[]).length;
  const text = await encryptKeyExport(json, password);
  const date = new Date().toISOString().slice(0, 10);
  const saved = await saveFile(`jsmessenger-keys-${date}.txt`, new Blob([text], { type: "text/plain" }));
  return saved === null ? null : count;
}

/** Загрузить ключи из файла (своего или из Element). Возвращает число загруженных ключей. */
export async function importKeys(client: MatrixClient, file: File, password: string, onProgress?: (done: number, total: number) => void): Promise<number> {
  let json: string;
  try {
    json = await decryptKeyExport(await file.text(), password);
  } catch (e) {
    throw new Error((e as Error).message === "bad password" ? tr("Неверный пароль от файла") : tr("Это не файл с ключами"));
  }
  let total = 0;
  await cryptoOf(client).importRoomKeysAsJson(json, {
    progressCallback: (p) => {
      if (p.stage === "load_keys") {
        total = p.total;
        onProgress?.(p.successes, p.total);
      }
    },
  });
  return total || (JSON.parse(json) as unknown[]).length;
}
