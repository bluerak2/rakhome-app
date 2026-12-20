// 락홈 Android 빌드 패치 — 버전/앱 이름/아이콘/서명 설정
// 서명: android/app/rakhome-release.p12(PKCS12) 가 있으면 GitHub Actions secrets 로 주입된
//       릴리스 키스토어로 서명(assembleRelease). 없으면 assembleDebug 로 폴백.
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
const appVersionName = String(pkg.version || '1.1.0');
const appVersionCode = Number(pkg.versionCode) || 110;
const capCfg = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf-8'));
const appLabel = String(capCfg.appName || '락홈');

const androidMain = path.join(root, 'android', 'app', 'src', 'main');
if (!fs.existsSync(androidMain)) {
  console.error('android/ folder not found. Run `npx cap add android` first.');
  process.exit(1);
}

// 1. 앱 이름 (strings.xml)
try {
  const stringsPath = path.join(androidMain, 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let sx = fs.readFileSync(stringsPath, 'utf-8');
    sx = sx.replace(/(<string name="app_name">)[^<]*(<\/string>)/, `$1${appLabel}$2`);
    sx = sx.replace(/(<string name="title_activity_main">)[^<]*(<\/string>)/, `$1${appLabel}$2`);
    fs.writeFileSync(stringsPath, sx, 'utf-8');
    console.log('Patched strings.xml app_name =', appLabel);
  }
} catch (e) { console.warn('strings.xml patch skipped:', e.message); }

// 2. 런처 아이콘 — 락홈 공식 집 모양 v3 아이콘
const resDir = path.join(androidMain, 'res');
const icon192 = path.join(root, 'www', 'icons', 'icon-192.png');
const icon512 = path.join(root, 'www', 'icons', 'icon-512.png');
const mipmapFolders = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
for (const folder of mipmapFolders) {
  const dir = path.join(resDir, folder);
  if (!fs.existsSync(dir)) continue;
  const srcIcon = (folder === 'mipmap-xxhdpi' || folder === 'mipmap-xxxhdpi') ? icon512 : icon192;
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
    try { fs.copyFileSync(srcIcon, path.join(dir, name)); } catch (e) {}
  }
}
const bgColorPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
if (fs.existsSync(bgColorPath)) {
  fs.writeFileSync(bgColorPath,
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#C94A53</color>\n</resources>\n', 'utf-8');
}

// 3. AndroidManifest — 인터넷 권한
try {
  const manifestPath = path.join(androidMain, 'AndroidManifest.xml');
  let manifest = fs.readFileSync(manifestPath, 'utf-8');
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace('</manifest>', '    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>');
    fs.writeFileSync(manifestPath, manifest, 'utf-8');
    console.log('Patched AndroidManifest.xml (INTERNET)');
  }
} catch (e) { console.warn('AndroidManifest patch skipped:', e.message); }

// 4. app/build.gradle — versionName/versionCode + 릴리스 서명 설정(환경변수에서만 읽음)
const appGradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (fs.existsSync(appGradlePath)) {
  let gradle = fs.readFileSync(appGradlePath, 'utf-8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${appVersionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${appVersionName}"`);
  if (!gradle.includes('signingConfig signingConfigs.release')) {
    const re = /(buildTypes\s*\{\s*\n\s*release\s*\{\s*\n)/;
    if (re.test(gradle)) {
      gradle = gradle.replace(re, "$1            if (file('rakhome-release.p12').exists()) { signingConfig signingConfigs.release }\n");
    } else {
      console.warn('WARN: buildTypes.release block not matched for signingConfig');
    }
  }
  if (!gradle.includes('signingConfigs {')) {
    const signingBlock = `    signingConfigs {
        release {
            if (file('rakhome-release.p12').exists()) {
                storeFile file('rakhome-release.p12')
                storeType 'PKCS12'
                storePassword System.getenv('KEYSTORE_PASSWORD') ?: ''
                keyAlias System.getenv('KEY_ALIAS') ?: ''
                keyPassword System.getenv('KEY_PASSWORD') ?: ''
            }
        }
    }
    buildTypes {`;
    if (gradle.includes('    buildTypes {')) {
      gradle = gradle.replace('    buildTypes {', signingBlock);
    } else {
      console.warn('WARN: buildTypes block not matched for signingConfigs');
    }
  }
  fs.writeFileSync(appGradlePath, gradle, 'utf-8');
  console.log(`Updated app/build.gradle to v${appVersionName} (versionCode ${appVersionCode})`);
}

function findFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) { const f = findFile(p, name); if (f) return f; }
    else if (ent.name === name) return p;
  }
  return null;
}

// 5. MainActivity — 사진 고르기(content://)를 캐시로 복사해 FileProvider URI로 WebView에 전달(Android WebView 사진 첨부 보강)
try {
  const mainJava = findFile(path.join(root, 'android', 'app', 'src', 'main', 'java'), 'MainActivity.java');
  const tplPath = path.join(root, 'scripts', 'MainActivity.rakhome.java');
  if (mainJava && fs.existsSync(tplPath)) {
    const cur = fs.readFileSync(mainJava, 'utf-8');
    const pm = /package\s+([a-zA-Z0-9_.]+)\s*;/.exec(cur);
    const pkg = pm ? pm[1] : 'app.rakhome.couple';
    fs.writeFileSync(mainJava, fs.readFileSync(tplPath, 'utf-8').replace('__PACKAGE__', pkg), 'utf-8');
    console.log('Patched MainActivity.java (file picker copy-to-cache + background executor + RakHomeSave/DownloadListener) package', pkg);
  } else {
    console.warn('WARN: MainActivity.java or template not found');
  }
} catch (e) { console.warn('MainActivity patch skipped:', e.message); }

// 6. FileProvider 경로 + 매니페스트 provider
const resDir2 = path.join(androidMain, 'res');
try {
  const resXml = path.join(resDir2, 'xml');
  fs.mkdirSync(resXml, { recursive: true });
  fs.writeFileSync(path.join(resXml, 'rakhome_paths.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n    <cache-path name="rakhome_picks" path="rakhome_picks/" />\n    <cache-path name="rakhome_exports" path="rakhome_exports/" />\n</paths>\n', 'utf-8');
  const manifestPath = path.join(resDir2, '..', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf-8');
    if (!manifest.includes('androidx.core.content.FileProvider')) {
      const provider = '    <provider\n        android:name="androidx.core.content.FileProvider"\n        android:authorities="${applicationId}.fileprovider"\n        android:exported="false"\n        android:grantUriPermissions="true">\n        <meta-data\n            android:name="android.support.FILE_PROVIDER_PATHS"\n            android:resource="@xml/rakhome_paths" />\n    </provider>\n';
      manifest = manifest.replace('</application>', provider + '</application>');
      fs.writeFileSync(manifestPath, manifest, 'utf-8');
      console.log('Patched AndroidManifest.xml (FileProvider)');
    }
  }
} catch (e) { console.warn('FileProvider patch skipped:', e.message); }

// 7. v1.2.0: 시스템 바(상태표시줄·내비게이션 바) 초기 색 — 콜드 스타트 깜빡임 방지
// 라이트 values/styles.xml = #F8F9FB(어두운 아이콘), values-night/styles.xml = #121417(밝은 아이콘). 웹 applyTheme()이 이후 실시간 갱신.
try {
  const valuesDir = path.join(androidMain, 'res', 'values');
  const stylesPath = path.join(valuesDir, 'styles.xml');
  if (fs.existsSync(stylesPath)) {
    let sx = fs.readFileSync(stylesPath, 'utf-8');
    if (!sx.includes('android:statusBarColor')) {
      sx = sx.replace(/<\/style>/, '        <item name="android:statusBarColor">#F8F9FB</item>\n        <item name="android:navigationBarColor">#F8F9FB</item>\n        <item name="android:windowLightStatusBar">true</item>\n        <item name="android:windowLightNavigationBar">true</item>\n    </style>');
      fs.writeFileSync(stylesPath, sx, 'utf-8');
      console.log('Patched values/styles.xml (light system bars)');
    }
    const m = sx.match(/<style\s+name="AppTheme"[\s\S]*?<\/style>/);
    if (m) {
      const nightBlock = m[0]
        .replace(/<item name="android:statusBarColor">[^<]*<\/item>/, '<item name="android:statusBarColor">#121417</item>')
        .replace(/<item name="android:navigationBarColor">[^<]*<\/item>/, '<item name="android:navigationBarColor">#121417</item>')
        .replace(/<item name="android:windowLightStatusBar">[^<]*<\/item>/, '<item name="android:windowLightStatusBar">false</item>')
        .replace(/<item name="android:windowLightNavigationBar">[^<]*<\/item>/, '<item name="android:windowLightNavigationBar">false</item>');
      const nightDir = path.join(androidMain, 'res', 'values-night');
      fs.mkdirSync(nightDir, { recursive: true });
      fs.writeFileSync(path.join(nightDir, 'styles.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    ' + nightBlock + '\n</resources>\n', 'utf-8');
      console.log('Wrote values-night/styles.xml (dark system bars)');
    }
  }
} catch (e) { console.warn('System bar style patch skipped:', e.message); }

console.log(`RAKHOME Android v${appVersionName} patch complete!`);
