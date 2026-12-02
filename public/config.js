// Where the game server runs when these pages are served from somewhere else
// (GitHub Pages). Left empty when the Node server serves the pages itself.
window.CPG_SERVER = location.hostname.endsWith('github.io')
  ? 'https://coop-party-game.onrender.com'
  : '';
