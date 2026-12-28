# Windows Code Signing Guide (SmartScreen Elimination)

By default, open-source Windows builds (`Prowtege_*_x64-setup.exe` and `Prowtege_*_x64_en-US.msi`) are unsigned, which causes Microsoft Defender SmartScreen to show an _"Unknown publisher"_ prompt on first install.

Because **Prowtege** is MIT-licensed open-source software, you have two clean paths to signed Windows installers:

---

## Option 1 — Free Open-Source Signing via SignPath Foundation (Recommended)

[SignPath Foundation](https://signpath.org/) provides **free** Authenticode code-signing certificates for qualifying MIT/open-source projects integrated with GitHub Actions:

1. Apply at `https://signpath.org/` referencing `https://github.com/eect13/prowtege` (`MIT` license, public CI).
2. Add your SignPath organization ID, project slug, and API token as GitHub Actions secrets (`SIGNPATH_API_TOKEN`, `SIGNPATH_ORGANIZATION_ID`).
3. Sign the built `.exe` and `.msi` artifacts from `src-tauri/target/release/bundle/` in a release workflow before uploading to GitHub Releases.

---

## Option 2 — Local Authenticode Signing (OV / EV Certificate or Azure Trusted Signing)

Tauri 2 natively supports Windows Authenticode signing inside `src-tauri/tauri.conf.json`:

```json
{
  "bundle": {
    "windows": {
      "certificateThumbprint": "YOUR_40_HEX_CERT_THUMBPRINT",
      "digestAlgorithm": "sha256",
      "timestampUrl": "http://timestamp.digicert.com"
    }
  }
}
```

Or using a custom signing tool (e.g. **Azure Trusted Signing** / hardware token) via `signCommand`:

```json
{
  "bundle": {
    "windows": {
      "signCommand": "signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 %1"
    }
  }
}
```

Never commit private keys, `.pfx` files, or token PINs to git.
