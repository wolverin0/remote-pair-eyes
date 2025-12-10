# Meta Test Android App - Development Notes

## ADB from WSL
Since this is a WSL environment, the Android phone is connected to Windows, not WSL directly.
**Always run ADB commands through PowerShell:**

```bash
# List devices
powershell.exe -Command "adb devices"

# Install APK (use -s for specific device if multiple connected)
powershell.exe -Command "adb -s R5CY12QP2KL install -r 'G:\\_OneDrive\\OneDrive\\Desktop\\Py Apps\\metasdk\\metatest\\app\\build\\outputs\\apk\\debug\\app-debug.apk'"

# View logs
powershell.exe -Command "adb logcat -s RemotePairEyes:* AndroidRuntime:E"
```

## Build Commands
```bash
# Build debug APK
cd /mnt/g/_OneDrive/OneDrive/Desktop/Py\ Apps/metasdk/metatest
./gradlew assembleDebug

# Build and install (won't work directly - use PowerShell adb install after)
./gradlew assembleDebug && powershell.exe -Command "adb install -r 'G:\\_OneDrive\\OneDrive\\Desktop\\Py Apps\\metasdk\\metatest\\app\\build\\outputs\\apk\\debug\\app-debug.apk'"
```

## Key Files
- `app/src/main/java/com/example/metatest/MainActivity.kt` - Main app code
- `app/src/main/java/com/example/metatest/crypto/EncryptionManager.kt` - E2E encryption

## Backend
The companion backend is at: `/mnt/g/_OneDrive/OneDrive/Desktop/Py Apps/metasdk/meta-glasses-companion/`
- Backend server: `apps/backend/` (port 8000)
- Dashboard: `apps/dashboard/` (port 5173)
- Backend IP configured in MainActivity: `192.168.100.155`
