param(
    [string]$ApiBaseUrl = 'https://ktssh.atarionsolutions.com/api',
    [string]$BuildName = '1.0.6',
    [int]$BuildNumber = 7
)

$ErrorActionPreference = 'Stop'
$mobileRoot = Join-Path $PSScriptRoot '../frontend_mobile'
if (-not (Test-Path (Join-Path $mobileRoot 'android/key.properties'))) {
    throw 'Configure android/key.properties and the release keystore first. See deploy/README.md.'
}
if ($ApiBaseUrl -notmatch '^https://') {
    throw 'The release app requires an HTTPS API URL.'
}

$defines = @{ API_BASE_URL = $ApiBaseUrl.TrimEnd('/') }
$firebasePath = Join-Path $mobileRoot 'android/app/google-services.json'
if (Test-Path $firebasePath) {
    $firebase = Get-Content $firebasePath -Raw | ConvertFrom-Json
    $client = $firebase.client | Where-Object {
        $_.client_info.android_client_info.package_name -eq 'com.example.smart_sports_hub'
    } | Select-Object -First 1
    if (-not $client) { throw 'Firebase configuration does not match the Android package.' }
    $defines.FIREBASE_ENABLED = 'true'
    $defines.FIREBASE_PROJECT_ID = $firebase.project_info.project_id
    $defines.FIREBASE_API_KEY = $client.api_key[0].current_key
    $defines.FIREBASE_APP_ID = $client.client_info.mobilesdk_app_id
    $defines.FIREBASE_SENDER_ID = $firebase.project_info.project_number
}

$definesPath = Join-Path $mobileRoot 'build/ktssh-release-defines.json'
New-Item -ItemType Directory -Force (Split-Path $definesPath) | Out-Null
$defines | ConvertTo-Json | Set-Content $definesPath -Encoding UTF8
Push-Location $mobileRoot
try {
    & flutter build apk --release "--build-name=$BuildName" "--build-number=$BuildNumber" "--dart-define-from-file=$definesPath"
    if ($LASTEXITCODE -ne 0) { throw "APK build failed with exit code $LASTEXITCODE." }
    Write-Output "APK: $(Join-Path $mobileRoot 'build/app/outputs/flutter-apk/app-release.apk')"
} finally {
    Pop-Location
    Remove-Item -LiteralPath $definesPath -ErrorAction SilentlyContinue
}
