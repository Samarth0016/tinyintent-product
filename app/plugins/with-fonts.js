// Copies the app's .ttf files into android/app/src/main/assets/fonts at prebuild, where React Native finds them by file
// name (fontFamily: 'Outfit-SemiBold'). A local plugin instead of the expo-font package: no new dependency.
// The fonts (Inter, Outfit, JetBrains Mono) are SIL Open Font License, from Google Fonts.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = function withFonts(config, { dir = 'assets/fonts' } = {}) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const from = path.join(cfg.modRequest.projectRoot, dir);
      const to = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets', 'fonts');
      fs.mkdirSync(to, { recursive: true });
      for (const f of fs.readdirSync(from).filter((n) => n.endsWith('.ttf') || n.endsWith('-OFL.txt'))) {
        fs.copyFileSync(path.join(from, f), path.join(to, f));
      }
      return cfg;
    },
  ]);
};
