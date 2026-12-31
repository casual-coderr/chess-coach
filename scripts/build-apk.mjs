// Builds the Android app and copies it to ChessCoach.apk. Needs JDK 21 or newer (JAVA_HOME) and the Android SDK.
import { spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const gradle = process.platform === 'win32' ? '.\\gradlew.bat' : 'sh ./gradlew';
// JAVA_HOME wins over a different Java set in the user's own Gradle settings.
const jdk = (process.env.JAVA_HOME || '').replace(/\\/g, '/').replace(/\/$/, '');
const r = spawnSync(`${gradle} assembleDebug --console=plain${jdk ? ` "-Dorg.gradle.java.home=${jdk}"` : ''}`, { cwd: `${root}/android`, stdio: 'inherit', shell: true });
if (r.status !== 0) process.exit(r.status || 1);
copyFileSync(`${root}/android/app/build/outputs/apk/debug/app-debug.apk`, `${root}/ChessCoach.apk`);
console.log('Built ChessCoach.apk');
