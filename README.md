# QwenTube - Eclipse Music Addon

YouTube Music addon for Eclipse Music using Piped instances. Streams Opus audio format.

## Features

- Search YouTube Music for tracks (songs only)
- Stream high-quality Opus audio via Piped API
- Uses only working Piped instances from https://piped-instances.kavin.rocks/
- Automatic instance failover for reliability
- No health checks needed (API only returns working instances)
- Supports all Eclipse features: playback, playlists, queue management, etc.

## Installation

### Local Development

```bash
npm install
npm start
```

The server will start on `http://localhost:3000`

### Testing on iPhone/iPad

1. Find your Mac's local IP: `ipconfig getifaddr en0`
2. The server binds to all interfaces (0.0.0.0) by default
3. On your iPhone, use: `http://YOUR_IP:3000`

## Installing in Eclipse Music

1. Open Eclipse Music
2. Go to Settings → Connections → Add Connection → Addon
3. Paste your addon URL:
   - Local: `http://localhost:3000`
   - Network: `http://YOUR_IP:3000`
   - Deployed: `https://your-domain.com`
4. Tap Install

## Deployment Options

### Cloudflare Workers (Recommended - Free)

1. Create a `wrangler.toml`:
```toml
name = "qwentube"
main = "index.js"
compatibility_date = "2024-01-01"
```

2. Deploy:
```bash
npm install -g wrangler
wrangler login
wrangler deploy
```

### Vercel

1. Create `vercel.json`:
```json
{
  "rewrites": [
    { "source": "/(.*)", "destination": "/api/index" }
  ]
}
```

2. Create `api/index.js` that exports the Hono app

### Railway / Fly.io / Any Node.js Host

```bash
npm install
npm start
```

Set the `PORT` environment variable as needed.

## API Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /manifest.json` | Addon manifest (required) |
| `GET /search?q={query}` | Search for music (required) |
| `GET /stream/{id}` | Get stream URL (required) |
| `GET /album/{id}` | Album details (optional) |
| `GET /artist/{id}` | Artist details (optional) |
| `GET /playlist/{id}` | Playlist details (optional) |
| `GET /health` | Health check (info only) |

## Architecture

Similar to Monochrome, QwenTube:

1. **Fetches Piped instances** from kavin.rocks API (cached for 5 minutes)
2. **Searches** across all Piped instances with automatic failover
3. **Caches track metadata** in memory for fast stream resolution
4. **Returns best quality audio** streams (sorted by bitrate)
5. **Supports catalog browsing** for albums, artists, and playlists

No health checks needed - the Piped instances API only returns working instances.

## Differences from Monochrome

- Uses YouTube/Piped instead of TIDAL/Qobuz
- No authentication required
- Simpler architecture (no token system, no Redis)
- Free to use with no subscription needed
- All content from YouTube Music catalog

## Troubleshooting

### "All Piped instances failed"
- Check your internet connection
- The Piped instances may be temporarily unavailable
- Try refreshing Eclipse or restarting the addon

### Slow search results
- First search fetches the instance list (subsequent searches are faster)
- Some Piped instances may be slower than others
- The addon automatically tries the fastest working instance

### No audio playing
- Verify the stream URL is accessible (no CORS issues)
- Try a different video/track
- Check Eclipse's audio format support (MP3, AAC, FLAC, etc.)

## License

MIT License - Feel free to modify and distribute.
