export const GITHUB_ACTIONS_APK_YAML = `name: Build Android APK

on:
  push:
    branches:
      - main
      - master
    tags:
      - 'v*'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build-apk:
    runs-on: ubuntu-24.04
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Setup Java 21
        uses: actions/setup-java@v5
        with:
          distribution: 'temurin'
          java-version: '21'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-35 build-tools;35.0.0'

      - name: Install web dependencies & build
        run: |
          npm install --legacy-peer-deps
          npm run build

      - name: Setup Capacitor Android
        run: |
          npm install --legacy-peer-deps --no-save @capacitor/core@^7 @capacitor/cli@^7 @capacitor/android@^7
          if [ ! -d "android" ]; then
            npx cap add android
          fi
          npx cap sync android

      - name: Configure version & Android permissions
        run: |
          VERSION_CODE="\${{ github.run_number }}"
          if [[ "\${{ github.ref }}" == refs/tags/v* ]]; then
            VERSION_NAME="\${GITHUB_REF_NAME#v}"
          else
            VERSION_NAME="1.0.\${{ github.run_number }}"
          fi
          export VERSION_NAME VERSION_CODE
          echo "VERSION_NAME=\${VERSION_NAME}" >> "$GITHUB_ENV"
          echo "VERSION_CODE=\${VERSION_CODE}" >> "$GITHUB_ENV"

          node -e '
            const fs = require("fs");
            const code = process.env.VERSION_CODE;
            const name = process.env.VERSION_NAME;
            if (!code || !/^\\d+$/.test(code) || !name) {
              throw new Error(\`Invalid version values: code=\${code}, name=\${name}\`);
            }
            const gradlePath = "android/app/build.gradle";
            let gradle = fs.readFileSync(gradlePath, "utf8");
            gradle = gradle.replace(/versionCode\\s+\\d+/, \`versionCode \${code}\`);
            gradle = gradle.replace(/versionName\\s+"[^"]*"/, \`versionName "\${name}"\`);
            fs.writeFileSync(gradlePath, gradle, "utf8");
            console.log(\`Patched build.gradle -> versionCode \${code}, versionName "\${name}"\`);

            const manifestPath = "android/app/src/main/AndroidManifest.xml";
            let manifest = fs.readFileSync(manifestPath, "utf8");
            const perms = [
              "android.permission.POST_NOTIFICATIONS",
              "android.permission.READ_MEDIA_VIDEO",
              "android.permission.READ_MEDIA_IMAGES",
              "android.permission.READ_MEDIA_AUDIO",
            ];
            const missing = perms.filter((p) => !manifest.includes(p));
            if (missing.length > 0) {
              const block = missing.map((p) => \`    <uses-permission android:name="\${p}" />\`).join("\\n") + "\\n";
              manifest = manifest.replace("<application", block + "    <application");
              fs.writeFileSync(manifestPath, manifest, "utf8");
            }
          '

      - name: Cache debug keystore for seamless updates
        uses: actions/cache@v4
        with:
          path: ~/.android/debug.keystore
          key: klipfoto-debug-keystore-v1

      - name: Ensure debug keystore exists
        run: |
          mkdir -p ~/.android
          if [ ! -f ~/.android/debug.keystore ]; then
            keytool -genkey -v -keystore ~/.android/debug.keystore \\
              -storepass android -alias androiddebugkey -keypass android \\
              -keyalg RSA -keysize 2048 -validity 10000 \\
              -dname "CN=Android Debug,O=Android,C=US"
          fi

      - name: Build Android APK
        working-directory: android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug --no-daemon

      - name: Prepare versioned APK file
        run: |
          mkdir -p release-apk
          cp android/app/build/outputs/apk/debug/app-debug.apk "release-apk/KlipFoto-v\${VERSION_NAME}.apk"
          ls -lh release-apk/

      - name: Upload APK artifact
        uses: actions/upload-artifact@v4
        with:
          name: KlipFoto-APK
          path: release-apk/*.apk
          retention-days: 30

      - name: Publish APK to GitHub Releases
        uses: softprops/action-gh-release@v2
        with:
          tag_name: v\${{ env.VERSION_NAME }}
          name: KlipFoto v\${{ env.VERSION_NAME }}
          files: release-apk/*.apk
          generate_release_notes: true
          draft: false
          prerelease: false
`;

export const CAPACITOR_CONFIG_JSON = `{
  "appId": "com.klipfoto.app",
  "appName": "KlipFoto",
  "webDir": "dist",
  "server": {
    "androidScheme": "https"
  }
}
`;

export function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
