# Contributing to Air Control

Thanks for wanting to help improve Air Control! Contributions of all sizes—bug fixes, gesture tuning, UI polish, and documentation—are welcome.

## Development Setup

1. **Fork** the repository on GitHub and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/air-control.git
   cd air-control
   ```
2. **Create a branch** for your change:
   ```bash
   git checkout -b fix/my-change
   ```
3. **Install dependencies and run**:
   ```bash
   npm install
   npm start
   ```
4. **Run the gesture test suite** (no webcam needed):
   ```bash
   npm test
   ```

## Pull Request Checklist

- [ ] `npm test` passes cleanly with no skipped or failing cases.
- [ ] Gesture logic changes include corresponding cases in `test/gestures.test.mjs`.
- [ ] No unnecessary external network requests or telemetry were added.
- [ ] Changes stay focused and easy to review.

## Reporting Bugs

Please open a [Bug Report](../../issues/new?template=bug_report.md) and include:
- **OS & Architecture** (e.g., Windows 11 x64, macOS 15 Apple Silicon M2)
- **App Version** (e.g., `v1.0.0` installer or commit hash if running from source)
- **Webcam / Lighting Setup** (built-in laptop camera vs external USB webcam)
- Clear steps to reproduce and any console/error output.
