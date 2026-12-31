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

// 4. Generate native Android MediaStore saver bridge & patch MainActivity
const packageMatch = manifest.match(/package="([^"]+)"/);
const appPackage = packageMatch?.[1] || 'com.klipfoto.app';
const packageRelPath = appPackage.split('.').join(path.sep);
const javaDir = path.join('android', 'app', 'src', 'main', 'java', packageRelPath);

fs.mkdirSync(javaDir, {recursive: true});

const bridgeJava = `package ${appPackage};

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public class KlipFotoNativeBridge {
    private static final String SUBFOLDER = "KlipFoto";
    private final Activity activity;
    private final ConcurrentHashMap<String, SaveSession> sessions = new ConcurrentHashMap<>();

    private static class SaveSession {
        OutputStream stream;
        Uri contentUri;
        File file;
        String location;
        String mimeType;
        boolean isMediaStore;
        boolean isCache;
    }

    public KlipFotoNativeBridge(Activity activity) {
        this.activity = activity;
    }

    public void attachDownloadListener(WebView webView) {
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
                if (url == null) return;
                String lower = url.toLowerCase(Locale.US);
                if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
                    return;
                }
                final String guessedName = sanitizeName(URLUtil.guessFileName(url, contentDisposition, mimeType));
                final String resolvedMime = resolveMime(guessedName, mimeType);
                activity.runOnUiThread(() -> enqueueHttpDownload(url, userAgent, guessedName, resolvedMime));
            }
        });
    }

    private void enqueueHttpDownload(String url, String userAgent, String fileName, String mimeType) {
        try {
            DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) throw new IllegalStateException("DownloadManager unavailable");
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(fileName);
            req.setDescription("KlipFoto");
            if (userAgent != null && !userAgent.isEmpty()) {
                req.addRequestHeader("User-Agent", userAgent);
            }
            if (mimeType != null && !mimeType.isEmpty()) {
                req.setMimeType(mimeType);
            }
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            dm.enqueue(req);
            Toast.makeText(activity, "Mengunduh " + fileName + "...", Toast.LENGTH_SHORT).show();
        } catch (Throwable err) {
            openUrl(url);
        }
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return true;
    }

    @JavascriptInterface
    public String beginSave(String filename, String mimeType) {
        return beginSaveInternal(filename, mimeType, false);
    }

    @JavascriptInterface
    public String beginCacheSave(String filename, String mimeType) {
        return beginSaveInternal(filename, mimeType, true);
    }

    private String beginSaveInternal(String filename, String mimeType, boolean isCache) {
        String safeName = sanitizeName(filename);
        String resolvedMime = resolveMime(safeName, mimeType);
        String id = UUID.randomUUID().toString();
        ContentResolver resolver = activity.getContentResolver();
        Uri createdUri = null;
        OutputStream out = null;

        try {
            SaveSession session = new SaveSession();
            session.mimeType = resolvedMime;
            session.isCache = isCache;

            if (isCache) {
                File dir = new File(activity.getCacheDir(), "klipfoto_share");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("Cannot create share cache dir");
                }
                cleanOldCacheFiles(dir);
                File target = new File(dir, System.currentTimeMillis() + "_" + safeName);
                out = new FileOutputStream(target);
                session.stream = out;
                session.file = target;
                session.location = target.getName();
                session.isMediaStore = false;
                sessions.put(id, session);
                return okBeginJson(id, session.location);
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Uri collection;
                String relDir;
                if (resolvedMime.startsWith("video/")) {
                    collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                    relDir = Environment.DIRECTORY_MOVIES + "/" + SUBFOLDER;
                } else if (resolvedMime.startsWith("audio/")) {
                    collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                    relDir = Environment.DIRECTORY_MUSIC + "/" + SUBFOLDER;
                } else if (resolvedMime.startsWith("image/")) {
                    collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                    relDir = Environment.DIRECTORY_PICTURES + "/" + SUBFOLDER;
                } else {
                    collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    relDir = Environment.DIRECTORY_DOWNLOADS + "/" + SUBFOLDER;
                }

                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relDir);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                createdUri = resolver.insert(collection, values);
                if (createdUri == null) {
                    throw new IllegalStateException("MediaStore insert returned null");
                }
                out = resolver.openOutputStream(createdUri, "w");
                if (out == null) {
                    throw new IllegalStateException("Unable to open output stream");
                }

                session.stream = out;
                session.contentUri = createdUri;
                session.location = relDir + "/" + safeName;
                session.isMediaStore = true;
                sessions.put(id, session);
                return okBeginJson(id, session.location);
            } else {
                String publicDirType;
                if (resolvedMime.startsWith("video/")) {
                    publicDirType = Environment.DIRECTORY_MOVIES;
                } else if (resolvedMime.startsWith("audio/")) {
                    publicDirType = Environment.DIRECTORY_MUSIC;
                } else if (resolvedMime.startsWith("image/")) {
                    publicDirType = Environment.DIRECTORY_PICTURES;
                } else {
                    publicDirType = Environment.DIRECTORY_DOWNLOADS;
                }
                File base = Environment.getExternalStoragePublicDirectory(publicDirType);
                File folder = new File(base, SUBFOLDER);
                if (!folder.exists() && !folder.mkdirs()) {
                    throw new IllegalStateException("Cannot create target directory");
                }
                File target = uniqueFile(folder, safeName);
                out = new FileOutputStream(target);

                session.stream = out;
                session.file = target;
                session.location = publicDirType + "/" + SUBFOLDER + "/" + target.getName();
                session.isMediaStore = false;
                sessions.put(id, session);
                return okBeginJson(id, session.location);
            }
        } catch (Throwable err) {
            closeQuietly(out);
            if (createdUri != null) {
                try {
                    resolver.delete(createdUri, null, null);
                } catch (Throwable ignored) {
                }
            }
            return errorJson(err.getMessage() != null ? err.getMessage() : "beginSave failed");
        }
    }

    @JavascriptInterface
    public String writeChunk(String id, String base64Chunk) {
        SaveSession session = id != null ? sessions.get(id) : null;
        if (session == null || session.stream == null) {
            return "err:Session not found";
        }
        try {
            if (base64Chunk != null && !base64Chunk.isEmpty()) {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                session.stream.write(bytes);
            }
            return "ok";
        } catch (Throwable err) {
            return "err:" + (err.getMessage() != null ? err.getMessage() : "write failed");
        }
    }

    @JavascriptInterface
    public String finishSave(String id) {
        SaveSession session = id != null ? sessions.remove(id) : null;
        if (session == null) {
            return errorJson("Session not found");
        }
        try {
            if (session.stream != null) {
                session.stream.flush();
                session.stream.close();
                session.stream = null;
            }

            Uri finalUri = null;
            if (session.isCache && session.file != null) {
                try {
                    finalUri = FileProvider.getUriForFile(
                            activity,
                            activity.getPackageName() + ".fileprovider",
                            session.file
                    );
                } catch (Throwable ignored) {
                    finalUri = Uri.fromFile(session.file);
                }
            } else if (session.isMediaStore && session.contentUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                activity.getContentResolver().update(session.contentUri, done, null, null);
                finalUri = session.contentUri;
            } else if (session.file != null) {
                MediaScannerConnection.scanFile(
                        activity.getApplicationContext(),
                        new String[]{session.file.getAbsolutePath()},
                        new String[]{session.mimeType},
                        null
                );
                try {
                    finalUri = FileProvider.getUriForFile(
                            activity,
                            activity.getPackageName() + ".fileprovider",
                            session.file
                    );
                } catch (Throwable ignored) {
                    finalUri = Uri.fromFile(session.file);
                }
            }

            JSONObject obj = new JSONObject();
            obj.put("ok", true);
            obj.put("location", session.location != null ? session.location : "");
            obj.put("uri", finalUri != null ? finalUri.toString() : "");
            return obj.toString();
        } catch (Throwable err) {
            cleanupSession(session);
            return errorJson(err.getMessage() != null ? err.getMessage() : "finishSave failed");
        }
    }

    @JavascriptInterface
    public void cancelSave(String id) {
        SaveSession session = id != null ? sessions.remove(id) : null;
        if (session != null) {
            cleanupSession(session);
        }
    }

    @JavascriptInterface
    public boolean shareUri(String uriString, String mimeType, String title, String text) {
        if (uriString == null || uriString.isEmpty()) return false;
        try {
            final Uri uri = Uri.parse(uriString);
            final String resolvedMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "*/*";
            activity.runOnUiThread(() -> {
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(resolvedMime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    if (text != null && !text.isEmpty()) {
                        send.putExtra(Intent.EXTRA_TEXT, text);
                    }
                    if (title != null && !title.isEmpty()) {
                        send.putExtra(Intent.EXTRA_TITLE, title);
                    }
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    send.setClipData(ClipData.newRawUri(title != null ? title : "KlipFoto", uri));
                    Intent chooser = Intent.createChooser(send, title != null && !title.isEmpty() ? title : "Bagikan");
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    activity.startActivity(chooser);
                } catch (Throwable ignored) {
                    Toast.makeText(activity, "Tidak ada aplikasi untuk membuka file ini.", Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean openUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.US);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            return false;
        }
        try {
            final Uri uri = Uri.parse(url);
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    activity.startActivity(intent);
                } catch (Throwable ignored) {
                }
            });
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void cleanupSession(SaveSession session) {
        closeQuietly(session.stream);
        session.stream = null;
        if (session.isMediaStore && session.contentUri != null) {
            try {
                activity.getContentResolver().delete(session.contentUri, null, null);
            } catch (Throwable ignored) {
            }
        }
        if (session.file != null && session.file.exists()) {
            try {
                //noinspection ResultOfMethodCallIgnored
                session.file.delete();
            } catch (Throwable ignored) {
            }
        }
    }

    private static void closeQuietly(OutputStream out) {
        if (out != null) {
            try {
                out.close();
            } catch (Throwable ignored) {
            }
        }
    }

    private static void cleanOldCacheFiles(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - 6 * 60 * 60 * 1000L;
        for (File f : files) {
            if (f.isFile() && f.lastModified() < cutoff) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    private static File uniqueFile(File folder, String name) {
        File candidate = new File(folder, name);
        if (!candidate.exists()) return candidate;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            File alt = new File(folder, base + " (" + i + ")" + ext);
            if (!alt.exists()) return alt;
        }
        return new File(folder, base + "_" + System.currentTimeMillis() + ext);
    }

    private static String sanitizeName(String raw) {
        String base = raw == null ? "" : raw;
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\\\'));
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[<>:\\"/\\\\\\\\|?*#%\\\\x00-\\\\x1F]", "_")
                .replaceAll("\\\\.{2,}", ".")
                .replaceAll("\\\\s+", " ")
                .trim();
        if (base.isEmpty() || base.equals(".")) {
            return "klipfoto-" + System.currentTimeMillis() + ".bin";
        }
        if (base.length() > 120) {
            int dot = base.lastIndexOf('.');
            String ext = dot > 0 && base.length() - dot <= 10 ? base.substring(dot) : "";
            base = base.substring(0, 120 - ext.length()) + ext;
        }
        return base;
    }

    private static String resolveMime(String filename, String rawMime) {
        String mime = rawMime != null ? rawMime.split(";")[0].trim().toLowerCase(Locale.US) : "";
        if (!mime.isEmpty() && !mime.equals("application/octet-stream") && !mime.equals("binary/octet-stream")) {
            return mime;
        }
        String lower = filename.toLowerCase(Locale.US);
        int dot = lower.lastIndexOf('.');
        String ext = dot >= 0 && dot < lower.length() - 1 ? lower.substring(dot + 1) : "";
        switch (ext) {
            case "mp4":
            case "m4v":
                return "video/mp4";
            case "webm":
                return "video/webm";
            case "mkv":
                return "video/x-matroska";
            case "mov":
                return "video/quicktime";
            case "avi":
                return "video/x-msvideo";
            case "mp3":
                return "audio/mpeg";
            case "m4a":
                return "audio/mp4";
            case "wav":
                return "audio/wav";
            case "ogg":
                return "audio/ogg";
            case "jpg":
            case "jpeg":
                return "image/jpeg";
            case "png":
                return "image/png";
            case "webp":
                return "image/webp";
            case "gif":
                return "image/gif";
            case "json":
                return "application/json";
            case "srt":
                return "text/plain";
            case "apk":
                return "application/vnd.android.package-archive";
            default:
                if (!ext.isEmpty()) {
                    String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    if (guessed != null && !guessed.isEmpty()) return guessed;
                }
                return "application/octet-stream";
        }
    }

    private static String okBeginJson(String id, String location) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("location", location != null ? location : "");
            return obj.toString();
        } catch (Throwable err) {
            return "{\\"error\\":\\"json_error\\"}";
        }
    }

    private static String errorJson(String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("error", message != null ? message : "unknown_error");
            return obj.toString();
        } catch (Throwable err) {
            return "{\\"error\\":\\"unknown_error\\"}";
        }
    }
}
`;

fs.writeFileSync(path.join(javaDir, 'KlipFotoNativeBridge.java'), bridgeJava, 'utf8');

const mainActivityJavaPath = path.join(javaDir, 'MainActivity.java');
const patchedMainActivity = `package ${appPackage};

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean klipFotoBridgeReady = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applySafeAreaInsets();
        attachKlipFotoBridge();
    }

    @Override
    public void onStart() {
        super.onStart();
        applySafeAreaInsets();
        attachKlipFotoBridge();
    }

    private void applySafeAreaInsets() {
        try {
            View root = findViewById(android.R.id.content);
            if (root == null) return;
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
                Insets insets = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(root);
        } catch (Throwable ignored) {
        }
    }

    private void attachKlipFotoBridge() {
        if (klipFotoBridgeReady) return;
        try {
            if (getBridge() == null) return;
            WebView webView = getBridge().getWebView();
            if (webView == null) return;
            KlipFotoNativeBridge nativeBridge = new KlipFotoNativeBridge(this);
            webView.addJavascriptInterface(nativeBridge, "KlipFotoNative");
            nativeBridge.attachDownloadListener(webView);
            klipFotoBridgeReady = true;
        } catch (Throwable ignored) {
        }
    }
}
`;

fs.writeFileSync(mainActivityJavaPath, patchedMainActivity, 'utf8');

// Also ensure file_paths.xml exists and includes cache-path + external-path
const xmlDir = path.join(resDir, 'xml');
const filePathsXmlPath = path.join(xmlDir, 'file_paths.xml');
fs.mkdirSync(xmlDir, {recursive: true});
if (!fs.existsSync(filePathsXmlPath) || !fs.readFileSync(filePathsXmlPath, 'utf8').includes('cache-path')) {
  fs.writeFileSync(
    filePathsXmlPath,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="external_files" path="." />
    <cache-path name="cache_files" path="." />
    <files-path name="internal_files" path="." />
</paths>
`,
    'utf8',
  );
}

console.log(
  `Configured Android v${name} (code ${code}), signing, permissions, KlipFotoNative MediaStore bridge, and launcher icons.`,
);

