# Releasing Air Control

Releases are built automatically by [`.github/workflows/release.yml`](../.github/workflows/release.yml) using GitHub Actions (`windows-latest` for `Air-Control-Setup.exe` and `macos-14` for `Air-Control-mac-arm64.dmg`).

## Ship a New Release

1. Update `"version"` in `package.json` (for example, `"1.0.1"`).
2. Commit your changes:
   ```bash
   git add package.json
   git commit -m "chore: release v1.0.1"
   git push origin main
   ```
3. Create and push a matching `v*` tag (must match `package.json` version, otherwise the workflow fails immediately):
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
4. Open the **Actions** tab on GitHub and watch the **Release** workflow:
   - `test` runs `npm test` on Ubuntu and verifies the tag matches `package.json`.
   - `build-windows` and `build-mac` build the unsigned installers in parallel.
   - `release` publishes a GitHub Release for `v1.0.1` containing `Air-Control-Setup.exe` and `Air-Control-mac-arm64.dmg` with generated release notes and install instructions.

## Test a Build Without Releasing

1. Go to GitHub → **Actions** → **Release**.
2. Click **Run workflow** (`workflow_dispatch`) on `main`.
3. Download the `windows-installer` and `mac-installer` artifacts from the completed workflow run (no public Release is created).

## Re-run a Failed Build

1. Open the failed workflow run in the **Actions** tab.
2. Click **Re-run failed jobs** (or **Re-run all jobs**) in the top-right corner.
3. If you fixed a bug in code after tagging, bump the patch version (e.g. `v1.0.2`) or move the tag and push cleanly.
