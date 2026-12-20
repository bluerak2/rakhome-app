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

// 2. 런처 아이콘 v1.2.1 — 화이트 배경 + 새 집 모양 · Good Lock Glass에서 투명하게 보이도록 adaptive 3레이어 분리
//    · mipmap-anydpi-v26/ic_launcher.xml·ic_launcher_round.xml: <background @color #FFFFFF> + <foreground 투명 PNG> + <monochrome>
//    · 밀도별 foreground/monochrome(투명 RGBA 108dp 캔버스), 레거시 ic_launcher(.png)는 화이트 배경 완성 아이콘
const resDir = path.join(androidMain, 'res');
const iconSrcDir = path.join(root, 'scripts', 'android-icons');
const mipmapFolders = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
const densityNames = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
for (let i = 0; i < mipmapFolders.length; i++) {
  const dir = path.join(resDir, mipmapFolders[i]);
  fs.mkdirSync(dir, { recursive: true });
  const srcDir = path.join(iconSrcDir, densityNames[i]);
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png', 'ic_launcher_monochrome.png']) {
    const src = path.join(srcDir, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, name));
  }
}
const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
fs.mkdirSync(anydpiDir, { recursive: true });
const adaptiveXml = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n</adaptive-icon>\n';
fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf-8');
fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf-8');
const valuesDir = path.join(resDir, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(path.join(valuesDir, 'ic_launcher_background.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n', 'utf-8');
const drawableDir = path.join(resDir, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const statIcon = path.join(iconSrcDir, 'ic_stat_rakhome.png');
if (fs.existsSync(statIcon)) fs.copyFileSync(statIcon, path.join(drawableDir, 'ic_stat_rakhome.png'));
console.log('Patched adaptive launcher icons (white background + transparent foreground + monochrome)');

// 2-b. v1.2.2 — 홈 화면 위젯 리소스(layout · xml · drawable · values/values-night) 복사
function copyResDir(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, ent.name);
    const dst = path.join(dstDir, ent.name);
    if (ent.isDirectory()) copyResDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}
const widgetResDir = path.join(root, 'scripts', 'android-widget', 'res');
if (fs.existsSync(widgetResDir)) {
  copyResDir(widgetResDir, resDir);
  console.log('Copied RakHome home-screen widget resources (layout/xml/drawable/values/values-night)');
} else {
  console.warn('WARN: scripts/android-widget/res not found — widget resources skipped');
}

// 3. AndroidManifest — 인터넷 권한 + v1.2.1 알림 권한·수신기
const manifestPath = path.join(androidMain, 'AndroidManifest.xml');
try {
  let manifest = fs.readFileSync(manifestPath, 'utf-8');
  let manifestDirty = false;
  for (const perm of ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED']) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
      manifestDirty = true;
    }
  }
  if (!manifest.includes('RakHomeNotifyReceiver')) {
    const rx = '        <receiver android:name=".RakHomeNotifyReceiver" android:enabled="true" android:exported="false" />\n        <receiver android:name=".RakHomeNotifyBoot" android:enabled="true" android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.BOOT_COMPLETED" />\n                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />\n            </intent-filter>\n        </receiver>\n    </application>';
    manifest = manifest.replace('</application>', rx);
    manifestDirty = true;
  }
  if (!manifest.includes('android:roundIcon')) {
    manifest = manifest.replace(/(<application[\s\S]*?)android:icon="@mipmap\/ic_launcher"/, '$1android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher_round"');
    manifestDirty = true;
  }
  // v1.2.3: 홈 화면 네이티브 위젯(AppWidgetProvider) 3종 등록 — 삼성 One UI 위젯 목록에 '락홈 3'(3개)으로 나타난다.
  //   ① 4×2 다가오는 4일 · ② 2×2 남은 생활비 (RakHomeWidgetProvider — 기존 클래스명 유지) · ③ 2×2 임박 D-day
  // v1.2.6: ④ 4×4 월간 달력 (RakHomeMonthWidgetProvider) 추가 → 위젯 목록 '락홈 4'
  const widgetReceivers = [
    { name: 'RakHomeWidgetProvider', label: '락홈 · 남은 생활비', info: '@xml/rakhome_widget_info' },
    { name: 'RakHomeScheduleWidgetProvider', label: '락홈 · 다가오는 4일', info: '@xml/rakhome_schedule_widget_info' },
    { name: 'RakHomeDdayWidgetProvider', label: '락홈 · 임박 D-day', info: '@xml/rakhome_dday_widget_info' },
    { name: 'RakHomeMonthWidgetProvider', label: '락홈 · 월간 달력', info: '@xml/rakhome_month_widget_info' },
  ];
  let widgetBlocks = '';
  for (const wr of widgetReceivers) {
    // 정확한 receiver 이름으로만 중복을 판단한다 (RakHomeWidgetProvider 가 다른 이름의 일부로 오인되지 않게)
    const rxRe = new RegExp('android:name="\\.' + wr.name + '"');
    if (!rxRe.test(manifest)) {
      widgetBlocks += '        <receiver android:name=".' + wr.name + '" android:enabled="true" android:exported="true" android:label="' + wr.label + '">\n' +
        '            <intent-filter>\n' +
        '                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />\n' +
        '            </intent-filter>\n' +
        '            <meta-data android:name="android.appwidget.provider" android:resource="' + wr.info + '" />\n' +
        '        </receiver>\n';
    }
  }
  if (widgetBlocks) {
    manifest = manifest.replace('</application>', widgetBlocks + '    </application>');
    manifestDirty = true;
  }
  if (manifestDirty) {
    fs.writeFileSync(manifestPath, manifest, 'utf-8');
    console.log('Patched AndroidManifest.xml (permissions + notify receivers + roundIcon + widget receivers x4)');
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
    fs.writeFileSync(mainJava, fs.readFileSync(tplPath, 'utf-8').replace(/__PACKAGE__/g, pkg), 'utf-8');
    console.log('Patched MainActivity.java (file picker copy-to-cache + background executor + RakHomeSave/RakHomeNotify/RakHomeWidget/DownloadListener) package', pkg);
    for (const tpl of ['RakHomeNotifyReceiver.rakhome.java', 'RakHomeNotifyBoot.rakhome.java', 'RakHomeWidgetProvider.rakhome.java', 'RakHomeScheduleWidgetProvider.rakhome.java', 'RakHomeDdayWidgetProvider.rakhome.java', 'RakHomeMonthWidgetProvider.rakhome.java']) {
      const p = path.join(root, 'scripts', tpl);
      if (fs.existsSync(p)) {
        const outName = tpl.replace('.rakhome.java', '.java');
        fs.writeFileSync(path.join(path.dirname(mainJava), outName), fs.readFileSync(p, 'utf-8').replace(/__PACKAGE__/g, pkg), 'utf-8');
        console.log('Wrote', outName);
      }
    }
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
