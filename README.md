# LanternDL

LanternDL turns `yt-dlp` into a small, private-by-link download console available to devices on your local network.

> LanternDL is under active construction. Use it only for media you have permission to download and in accordance with the source platform's terms.

## Requirements

- Node.js 20+
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp)
- `ffmpeg` (strongly recommended)

## Run

```sh
npm start
```

The CLI prints a tokenized LAN address you can open on another device. Downloads are saved to `./downloads` by default.

```text
lanterndl --port 4545 --output ./downloads
```
