# Tank Evolution for Windows

A small app that shows the live game (https://tankevolution.com) in its own window. Game updates published to the
website appear in it by themselves, so it only needs building again when something in this folder changes.

Build it from a SHORT folder path (for example C:\tank-app), or Electron can't find its own files:

    npm ci
    node node_modules/electron/install.js
    npm run pack

- `dist/Tank-Evolution-Setup.exe` is the installer to share.
- `dist/win-unpacked` is the plain folder that Steam would need.
- `icon.png` is made from `../public/favicon.svg` with `npx electron mkicon.js`.
- Not signed yet, so Windows warns people the first time they open the installer.
- The Steam version will need Steam's own payments in place of the website shop.
