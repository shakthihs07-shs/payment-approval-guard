// Copies the control room into docs/ for the public replay page.
import { copyFileSync } from 'node:fs';
for (const [a, b] of [['control.html', 'index.html'], ['control.js', 'control.js'], ['ui.js', 'ui.js'], ['message.js', 'message.js'], ['style.css', 'style.css']]) copyFileSync(`web/${a}`, `docs/${b}`);
