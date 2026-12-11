// После `tauri android init`: права в AndroidManifest.xml (камера, микрофон, уведомления, звук звонка).
// Проект src-tauri/gen/android генерируется заново при каждой сборке, поэтому правки — здесь.
import { readFileSync, writeFileSync } from "node:fs";

const file = "src-tauri/gen/android/app/src/main/AndroidManifest.xml";
let xml = readFileSync(file, "utf8");
const perms = [
  "android.permission.INTERNET",
  "android.permission.CAMERA",
  "android.permission.RECORD_AUDIO",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.VIBRATE",
];
const missing = perms.filter((p) => !xml.includes(`"${p}"`));
const lines = missing.map((p) => `    <uses-permission android:name="${p}" />`).join("\n");
// камера не обязательна: приложение ставится и на устройства без неё
const features =
  '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n' +
  '    <uses-feature android:name="android.hardware.microphone" android:required="false" />';
xml = xml.replace(/<application/, `${lines}\n${features}\n\n    <application`);
writeFileSync(file, xml);
console.log(`AndroidManifest.xml: добавлено прав — ${missing.length}`);

// ---------- push-уведомления (Firebase Cloud Messaging) ----------
// Включаются, только если есть настройки Firebase: переменная GOOGLE_SERVICES_JSON (секрет GitHub)
// или файл google-services.json в корне проекта. Без них сборка такая же, как раньше.
import { existsSync, mkdirSync, copyFileSync } from "node:fs";
const gen = "src-tauri/gen/android";
const gsJson = process.env.GOOGLE_SERVICES_JSON || (existsSync("google-services.json") ? readFileSync("google-services.json", "utf8") : "");
if (!gsJson.trim()) {
  console.log("push: нет google-services.json — собираю без push-уведомлений");
} else {
  const cfg = JSON.parse(gsJson);
  const pkg = "io.github.jedysan.jsmessenger";
  if (!cfg.client?.some((c) => c.client_info?.android_client_info?.package_name === pkg))
    throw new Error(`google-services.json: нет приложения ${pkg} — добавьте его в проект Firebase`);
  writeFileSync(`${gen}/app/google-services.json`, gsJson);

  // gradle: плагин google-services и библиотека Firebase Messaging
  const root = `${gen}/build.gradle.kts`;
  let g = readFileSync(root, "utf8");
  if (!g.includes("google-services")) g = g.replace(/(classpath\("com\.android\.tools\.build:gradle:[^"]+"\))/, `$1\n        classpath("com.google.gms:google-services:4.4.2")`);
  writeFileSync(root, g);
  const appGradle = `${gen}/app/build.gradle.kts`;
  let a = readFileSync(appGradle, "utf8");
  if (!a.includes("firebase-messaging")) {
    const deps = [
      'implementation(platform("com.google.firebase:firebase-bom:33.7.0"))',
      'implementation("com.google.firebase:firebase-messaging")',
      ...(a.includes("lifecycle-process") ? [] : ['implementation("androidx.lifecycle:lifecycle-process:2.8.7")']),
      ...(a.includes("androidx.webkit") ? [] : ['implementation("androidx.webkit:webkit:1.12.1")']),
    ];
    a = a.replace(/dependencies \{/, `dependencies {\n    ${deps.join("\n    ")}`);
    a += `\napply(plugin = "com.google.gms.google-services")\n`;
  }
  writeFileSync(appGradle, a);

  // код: мост для приложения и приём уведомлений
  const src = `${gen}/app/src/main/java/${pkg.replaceAll(".", "/")}`;
  mkdirSync(src, { recursive: true });
  for (const f of ["JsmPush.kt", "JsmPushService.kt"]) copyFileSync(`scripts/android/${f}`, `${src}/${f}`);

  // MainActivity: мост в WebView, токен, нажатие на уведомление
  const mainFile = `${src}/MainActivity.kt`;
  let m = readFileSync(mainFile, "utf8");
  if (!m.includes("JsmPush")) {
    m = m.replace(/^(package [^\n]+\n)/, `$1\nimport android.content.Intent\nimport android.webkit.WebView\n`);
    if (/super\.onCreate\(savedInstanceState\)/.test(m))
      m = m.replace(/super\.onCreate\(savedInstanceState\)/, `super.onCreate(savedInstanceState)\n    JsmPush.onIntent(this, intent)\n    JsmPush.refreshToken(this)`);
    const extra = `
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    JsmPush.onIntent(this, intent)
  }

  override fun onResume() {
    super.onResume()
    JsmPush.clearAll(this)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    JsmPush.attach(this, webView)
  }
`;
    m = m.replace(/\}\s*$/, `${extra}}\n`);
  }
  writeFileSync(mainFile, m);

  // служба приёма сообщений FCM
  let man = readFileSync(file, "utf8");
  if (!man.includes("JsmPushService")) {
    man = man.replace(
      /<\/application>/,
      `    <service android:name=".JsmPushService" android:exported="false">\n            <intent-filter>\n                <action android:name="com.google.firebase.MESSAGING_EVENT" />\n            </intent-filter>\n        </service>\n    </application>`,
    );
    writeFileSync(file, man);
  }
  console.log("push: Firebase подключён (google-services.json, JsmPushService, мост JsmPushNative)");
}
