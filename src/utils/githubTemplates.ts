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

      - name: Compute app version
        run: |
          VERSION_CODE=$((100 + \${{ github.run_number }}))
          if [[ "\${{ github.ref }}" == refs/tags/v* ]]; then
            VERSION_NAME="\${GITHUB_REF_NAME#v}"
          else
            VERSION_NAME="1.1.\${{ github.run_number }}"
          fi
          echo "VERSION_NAME=\${VERSION_NAME}" >> "$GITHUB_ENV"
          echo "VERSION_CODE=\${VERSION_CODE}" >> "$GITHUB_ENV"
          echo "VITE_APP_VERSION=\${VERSION_NAME}" >> "$GITHUB_ENV"
          echo "Building KlipFoto v\${VERSION_NAME} (code \${VERSION_CODE})"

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

      - name: Setup Capacitor Android & native Local Notifications
        run: |
          npm install --legacy-peer-deps --no-save @capacitor/core@^7 @capacitor/cli@^7 @capacitor/android@^7 @capacitor/local-notifications@^7
          if [ ! -d "android" ]; then
            npx cap add android
          fi
          npx cap sync android

      - name: Apply KlipFoto Android launcher & notification icons
        run: |
          set -euo pipefail
          test -d "public/android-icons" || { echo "::error::Missing public/android-icons directory!"; exit 1; }
          rm -f android/app/src/main/res/mipmap-*/ic_launcher*.webp
          rm -f android/app/src/main/res/drawable/ic_launcher_background.xml
          rm -f android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml
          for DENSITY in mdpi hdpi xhdpi xxhdpi xxxhdpi; do
            SRC_DIR="public/android-icons/mipmap-\${DENSITY}"
            DST_DIR="android/app/src/main/res/mipmap-\${DENSITY}"
            mkdir -p "$DST_DIR"
            cp -f "\${SRC_DIR}/ic_launcher.png" "\${DST_DIR}/ic_launcher.png"
            cp -f "\${SRC_DIR}/ic_launcher_round.png" "\${DST_DIR}/ic_launcher_round.png"
            cp -f "\${SRC_DIR}/ic_launcher_foreground.png" "\${DST_DIR}/ic_launcher_foreground.png"
          done
          mkdir -p android/app/src/main/res/values
          cat > android/app/src/main/res/values/ic_launcher_background.xml << 'EOF'
          <?xml version="1.0" encoding="utf-8"?>
          <resources>
              <color name="ic_launcher_background">#040A18</color>
          </resources>
          EOF
          mkdir -p android/app/src/main/res/mipmap-anydpi-v26
          cat > android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml << 'EOF'
          <?xml version="1.0" encoding="utf-8"?>
          <adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
              <background android:drawable="@color/ic_launcher_background"/>
              <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
          </adaptive-icon>
          EOF
          cat > android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml << 'EOF'
          <?xml version="1.0" encoding="utf-8"?>
          <adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
              <background android:drawable="@color/ic_launcher_background"/>
              <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
          </adaptive-icon>
          EOF

          mkdir -p android/app/src/main/res/drawable
          cat > android/app/src/main/res/drawable/ic_stat_klipfoto.xml << 'EOF'
          <vector xmlns:android="http://schemas.android.com/apk/res/android"
              android:width="24dp"
              android:height="24dp"
              android:viewportWidth="24"
              android:viewportHeight="24">
              <path
                  android:fillColor="#FFFFFFFF"
                  android:pathData="M7,5.2C7,3.9 8.4,3.1 9.5,3.8L19.4,10.1C20.4,10.7 20.4,12.2 19.4,12.8L9.5,19.1C8.4,19.8 7,19 7,17.7V5.2ZM10.4,8.6V14.3L14.9,11.45L10.4,8.6Z" />
          </vector>
          EOF

      - name: Restore cached debug keystore (fallback when no Secret is set)
        uses: actions/cache@v4
        with:
          path: ~/.android/debug.keystore
          key: klipfoto-debug-keystore-v2
          restore-keys: |
            klipfoto-debug-keystore-

      - name: Configure permanent signing keystore
        env:
          ANDROID_KEYSTORE_BASE64: \${{ secrets.ANDROID_KEYSTORE_BASE64 }}
          ANDROID_KEYSTORE_PASSWORD: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          ANDROID_KEY_ALIAS: \${{ secrets.ANDROID_KEY_ALIAS }}
          ANDROID_KEY_PASSWORD: \${{ secrets.ANDROID_KEY_PASSWORD }}
        run: |
          mkdir -p ~/.android
          if [ -n "$ANDROID_KEYSTORE_BASE64" ] && [ -n "$ANDROID_KEYSTORE_PASSWORD" ] && [ -n "$ANDROID_KEY_ALIAS" ]; then
            echo "$ANDROID_KEYSTORE_BASE64" | base64 --decode > android/app/klipfoto-signing.jks
            echo "SIGN_MODE=secret" >> "$GITHUB_ENV"
            echo "SIGN_STORE_FILE=klipfoto-signing.jks" >> "$GITHUB_ENV"
            echo "SIGN_STORE_PASS=$ANDROID_KEYSTORE_PASSWORD" >> "$GITHUB_ENV"
            echo "SIGN_KEY_ALIAS=$ANDROID_KEY_ALIAS" >> "$GITHUB_ENV"
            echo "SIGN_KEY_PASS=\${ANDROID_KEY_PASSWORD:-$ANDROID_KEYSTORE_PASSWORD}" >> "$GITHUB_ENV"
          else
            if [ ! -f ~/.android/debug.keystore ]; then
              keytool -genkey -v -keystore ~/.android/debug.keystore \\
                -storepass android -alias androiddebugkey -keypass android \\
                -keyalg RSA -keysize 2048 -validity 10000 \\
                -dname "CN=KlipFoto,O=KlipFoto,C=ID"
            fi
            cp ~/.android/debug.keystore android/app/klipfoto-signing.jks
            echo "SIGN_MODE=cache" >> "$GITHUB_ENV"
            echo "SIGN_STORE_FILE=klipfoto-signing.jks" >> "$GITHUB_ENV"
            echo "SIGN_STORE_PASS=android" >> "$GITHUB_ENV"
            echo "SIGN_KEY_ALIAS=androiddebugkey" >> "$GITHUB_ENV"
            echo "SIGN_KEY_PASS=android" >> "$GITHUB_ENV"
          fi

      - name: Configure version, signing & Android permissions
        run: |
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
            const signingLines = [
              "        klipfoto {",
              "            storeFile file(System.getenv(\\\"SIGN_STORE_FILE\\\"))",
              "            storePassword System.getenv(\\\"SIGN_STORE_PASS\\\")",
              "            keyAlias System.getenv(\\\"SIGN_KEY_ALIAS\\\")",
              "            keyPassword System.getenv(\\\"SIGN_KEY_PASS\\\")",
              "        }",
            ].join("\\n");
            const signingBlock = ["", "    signingConfigs {", signingLines, "    }", ""].join("\\n");
            if (!gradle.includes("signingConfigs {")) {
              gradle = gradle.replace("buildTypes {", signingBlock + "\\n    buildTypes {");
            } else if (!gradle.includes("klipfoto {")) {
              gradle = gradle.replace("signingConfigs {", "signingConfigs {\\n" + signingLines);
            }
            if (/buildTypes\\s*\\{[\\s\\S]*?\\bdebug\\s*\\{/.test(gradle)) {
              gradle = gradle.replace(/\\bdebug\\s*\\{/, "debug {\\n            signingConfig signingConfigs.klipfoto");
            } else {
              gradle = gradle.replace("buildTypes {", "buildTypes {\\n        debug {\\n            signingConfig signingConfigs.klipfoto\\n        }");
            }
            if (/\\brelease\\s*\\{/.test(gradle)) {
              gradle = gradle.replace(/\\brelease\\s*\\{/, "release {\\n            signingConfig signingConfigs.klipfoto");
            }
            fs.writeFileSync(gradlePath, gradle, "utf8");

            const manifestPath = "android/app/src/main/AndroidManifest.xml";
            let manifest = fs.readFileSync(manifestPath, "utf8");
            const perms = [
              "android.permission.POST_NOTIFICATIONS",
              "android.permission.VIBRATE",
              "android.permission.WAKE_LOCK",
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

      - name: Build Android APK
        working-directory: android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug --no-daemon

      - name: Verify APK signing fingerprint & prepare release file
        run: |
          mkdir -p release-apk
          APK_PATH="release-apk/KlipFoto-v\${VERSION_NAME}.apk"
          cp android/app/build/outputs/apk/debug/app-debug.apk "$APK_PATH"
          keytool -printcert -jarfile "$APK_PATH" | grep -E "Owner:|SHA256:|Valid from:" || true
          rm -f android/app/klipfoto-signing.jks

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
  },
  "plugins": {
    "LocalNotifications": {
      "smallIcon": "ic_stat_klipfoto",
      "iconColor": "#2563EB"
    }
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
