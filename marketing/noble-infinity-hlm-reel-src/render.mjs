// Renders reel.html frame by frame in headless Chrome. `node render.mjs preview 1 5.5 ...` saves stills;
// `node render.mjs full out.mp4` encodes the whole reel with ffmpeg.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ffmpegPath from 'ffmpeg-static' // npm i ffmpeg-static
import { attach, sleep } from './cdp.mjs'
const here = dirname(fileURLToPath(import.meta.url))
const [mode, ...rest] = process.argv.slice(2)
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=9347', `--user-data-dir=${join(here, 'chrome-ud')}`, '--hide-scrollbars',
  '--force-device-scale-factor=1', '--window-size=1080,1920', '--allow-file-access-from-files', pathToFileURL(join(here, 'reel.html')).href
], { stdio: 'ignore' })
try {
  const p = await attach(9347, (t) => t.url.includes('reel.html'))
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false })
  await p.ev('window.ready')
  await sleep(500)
  if (mode === 'preview') {
    mkdirSync(join(here, 'prev'), { recursive: true })
    for (const t of rest) {
      await p.ev(`window.render(${t})`)
      writeFileSync(join(here, 'prev', `t${t}.jpg`), await p.shotData({ format: 'jpeg', quality: 80 }))
    }
    console.log('previews', rest.join(' '))
  } else {
    const fps = 30
    const end = await p.ev('window.END')
    const total = Math.round(end * fps)
    const ff = spawn(ffmpegPath, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', rest[0]], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = new Promise((r) => ff.on('close', r))
    const t0 = Date.now()
    for (let f = 0; f < total; f++) {
      await p.ev(`window.render(${(f / fps).toFixed(5)})`)
      const jpg = await p.shotData({ format: 'jpeg', quality: 96 })
      if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r))
      if (f % 300 === 0) console.log('frame', f, '/', total, Math.round((Date.now() - t0) / 1000) + 's')
    }
    ff.stdin.end()
    console.log('ffmpeg exit', await done, 'frames', total)
  }
  p.close()
} finally { chrome.kill() }
process.exit(0)
