import fs from 'node:fs';
import path from 'node:path';

const code = process.env.VERSION_CODE;
const name = process.env.VERSION_NAME;

if (!code || !/^\d+$/.test(code) || !name) {
  throw new Error(`Invalid version values: code=${code}, name=${name}`);
}

// 1. Update android/app/build.gradle (versionCode, versionName, signingConfigs)
const gradlePath = path.join('android', 'app', 'build.gradle');
if (!fs.existsSync(gradlePath)) {
  throw new Error(`Missing ${gradlePath}. Run "npx cap add android" first.`);
}

let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${code}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${name}"`);

const signingLines = [
  '        klipfoto {',
  '            storeFile file(System.getenv("SIGN_STORE_FILE"))',
  '            storePassword System.getenv("SIGN_STORE_PASS")',
  '            keyAlias System.getenv("SIGN_KEY_ALIAS")',
  '            keyPassword System.getenv("SIGN_KEY_PASS")',
  '        }',
].join('\n');

if (!gradle.includes('signingConfigs {')) {
  const signingBlock = `\n    signingConfigs {\n${signingLines}\n    }\n`;
  gradle = gradle.replace('buildTypes {', `${signingBlock}\n    buildTypes {`);
} else if (!gradle.includes('klipfoto {')) {
  gradle = gradle.replace('signingConfigs {', `signingConfigs {\n${signingLines}`);
}

if (!/signingConfig\s+signingConfigs\.klipfoto/.test(gradle)) {
  if (/buildTypes\s*\{[\s\S]*?\bdebug\s*\{/.test(gradle)) {
    gradle = gradle.replace(
      /\bdebug\s*\{/,
      'debug {\n            signingConfig signingConfigs.klipfoto',
    );
  } else {
    gradle = gradle.replace(
      'buildTypes {',
      'buildTypes {\n        debug {\n            signingConfig signingConfigs.klipfoto\n        }',
    );
  }

  if (/\brelease\s*\{/.test(gradle)) {
    gradle = gradle.replace(
      /\brelease\s*\{/,
      'release {\n            signingConfig signingConfigs.klipfoto',
    );
  }
}

fs.writeFileSync(gradlePath, gradle, 'utf8');

// 2. Ensure AndroidManifest.xml has required permissions and KlipFoto launcher icon references
const manifestPath = path.join('android', 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_AUDIO',
];

const missing = requiredPermissions.filter((p) => !manifest.includes(p));
const extraLines = [];
if (missing.length > 0) {
  extraLines.push(...missing.map((p) => `    <uses-permission android:name="${p}" />`));
}
if (!manifest.includes('android.permission.WRITE_EXTERNAL_STORAGE')) {
  extraLines.push(
    '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
  );
}
if (extraLines.length > 0) {
  manifest = manifest.replace('<application', `${extraLines.join('\n')}\n    <application`);
}

if (manifest.includes('android:icon=')) {
  manifest = manifest.replace(/android:icon="[^"]*"/, 'android:icon="@mipmap/ic_launcher"');
} else {
  manifest = manifest.replace('<application', '<application android:icon="@mipmap/ic_launcher"');
}

if (manifest.includes('android:roundIcon=')) {
  manifest = manifest.replace(/android:roundIcon="[^"]*"/, 'android:roundIcon="@mipmap/ic_launcher_round"');
} else {
  manifest = manifest.replace('<application', '<application android:roundIcon="@mipmap/ic_launcher_round"');
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 3. Remove legacy Capacitor blue-X launcher files so One UI / Android 8+ always renders KlipFoto icon
const resDir = path.join('android', 'app', 'src', 'main', 'res');
const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];

for (const d of densities) {
  const dstDir = path.join(resDir, `mipmap-${d}`);
  if (!fs.existsSync(dstDir)) continue;
  for (const entry of fs.readdirSync(dstDir)) {
    if (entry.endsWith('.webp') && entry.startsWith('ic_launcher')) {
      fs.unlinkSync(path.join(dstDir, entry));
    }
  }
}

for (const stale of [
  path.join(resDir, 'drawable', 'ic_launcher_background.xml'),
  path.join(resDir, 'drawable-v24', 'ic_launcher_foreground.xml'),
  path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml'),
  path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'),
]) {
  if (fs.existsSync(stale)) fs.unlinkSync(stale);
}

console.log(`Configured Android v${name} (code ${code}), signing, permissions, and launcher icons.`);
