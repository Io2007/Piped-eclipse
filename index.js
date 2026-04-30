import { Hono } from 'hono';
import { cors } from 'hono/cors';
import axios from 'axios';

const app = new Hono();
app.use('*', cors());

// Get working Piped instances from kavin.rocks
let PIPED_INSTANCES = [];
let lastFetch = 0;

async function fetchPipedInstances() {
  const now = Date.now();
  // Cache for 5 minutes
  if (PIPED_INSTANCES.length > 0 && now - lastFetch < 300000) {
    return PIPED_INSTANCES;
  }
  
  try {
    const res = await axios.get('https://piped-instances.kavin.rocks/', { timeout: 10000 });
    const data = Array.isArray(res.data) ? res.data : [];
    
    // Use all instances from the API (it only returns working ones)
    PIPED_INSTANCES = data
      .map(inst => inst.api_url)
      .filter(url => url && url.startsWith('http'));
    
    lastFetch = now;
    console.log(`Fetched ${PIPED_INSTANCES.length} Piped instances`);
    return PIPED_INSTANCES;
  } catch (e) {
    console.error('Failed to fetch Piped instances:', e.message);
    // Fallback to known working instances
    if (PIPED_INSTANCES.length === 0) {
      PIPED_INSTANCES = [
        'https://api.piped.private.coffee'
      ];
    }
    return PIPED_INSTANCES;
  }
}

async function pipedRequest(path, params = {}) {
  const instances = await fetchPipedInstances();
  
  // Try instances in order until one succeeds
  for (const instance of instances) {
    try {
      const res = await axios.get(instance + path, {
        params: { ...params, query: params.q || params.query }, // Use 'query' param name
        timeout: 8000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      if (res.data) return res.data;
    } catch (e) {
      // Try next instance
      continue;
    }
  }
  throw new Error('All Piped instances failed');
}

// In-memory cache for track metadata
const TRACK_CACHE = new Map();
const CACHE_TTL = 3600000; // 1 hour

function cacheTrack(id, data) {
  TRACK_CACHE.set(id, { ...data, cachedAt: Date.now() });
  // Limit cache size
  if (TRACK_CACHE.size > 1000) {
    const firstKey = TRACK_CACHE.keys().next().value;
    TRACK_CACHE.delete(firstKey);
  }
}

function getCachedTrack(id) {
  const cached = TRACK_CACHE.get(id);
  if (!cached) return null;
  if (Date.now() - cached.cachedAt > CACHE_TTL) {
    TRACK_CACHE.delete(id);
    return null;
  }
  return cached;
}

// Convert Piped duration (seconds or milliseconds) to seconds
function parseDuration(d) {
  if (!d) return undefined;
  if (typeof d === 'number') {
    // If > 10000, assume milliseconds
    return d > 10000 ? Math.floor(d / 1000) : d;
  }
  // Parse "MM:SS" or "HH:MM:SS" format
  const parts = String(d).split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

// Upgrade artwork URL to highest resolution (remove dimension limits and upgrade ytimg quality)
function upgradeArtworkUrl(url) {
  if (!url) return null;
  let result = url;
  // For ytimg, upgrade to maxresdefault for highest quality
  result = result.replace(/mqdefault\.jpg/g, 'maxresdefault.jpg');
  result = result.replace(/hqdefault\.jpg/g, 'maxresdefault.jpg');
  result = result.replace(/sddefault\.jpg/g, 'maxresdefault.jpg');
  // For googleusercontent, remove dimension parameters to get original/full resolution
  result = result.replace(/=w\d+-h\d+.*/g, '');
  return result;
}

// Manifest endpoint
app.get('/manifest.json', (c) => {
  return c.json({
    id: 'com.qwentube.addon',
    name: 'QwenTube',
    version: '1.0.0',
    description: 'YouTube Music via Piped instances. Opus audio streams.',
    icon: 'https://www.gstatic.com/youtube/img/promos/growth/ytm_icon_dark_144x144.png',
    resources: ['search', 'stream', 'catalog'],
    types: ['track', 'album', 'artist', 'playlist'],
    contentType: 'music'
  });
});

// Search endpoint - search for songs, albums, artists, and playlists
app.get('/search', async (c) => {
  const query = c.req.query('q') || '';
  const limit = Math.min(parseInt(c.req.query('limit') || '20'), 50);
  
  if (!query.trim()) {
    return c.json({ tracks: [], albums: [], artists: [], playlists: [] });
  }
  
  try {
    // Search for all content types - use 'query' param name for Piped API
    const searchResults = await pipedRequest('/search', {
      q: query,
      filter: 'music_songs'
    });
    
    const tracks = [];
    const albums = [];
    const artists = [];
    const playlists = [];
    
    // Process all result types - only include actual music tracks
    const items = searchResults.items || [];
    for (const item of items) {
      if (item.type === 'stream' && tracks.length < limit) {
        // Track/video
        const trackId = item.url.replace('/watch?v=', '');
        const trackData = {
          id: trackId,
          title: item.title || 'Unknown',
          artist: item.uploaderName || 'Unknown Artist',
          album: undefined,
          duration: parseDuration(item.duration),
          artworkURL: upgradeArtworkUrl(item.thumbnail),
          format: 'opus'
        };
        
        // Cache track metadata for stream resolution
        cacheTrack(trackId, {
          title: trackData.title,
          artist: trackData.artist,
          thumbnail: upgradeArtworkUrl(item.thumbnail),
          uploaderUrl: item.uploaderUrl
        });
        
        tracks.push(trackData);
      } else if (item.type === 'channel' && artists.length < limit) {
        // Artist/channel
        const artistId = item.url.replace('/channel/', '').replace('/about', '').replace('/', '');
        const artistData = {
          id: artistId,
          name: item.name || item.uploaderName || 'Unknown',
          artworkURL: upgradeArtworkUrl(item.thumbnail || item.avatar),
          genres: []
        };
        
        // Cache artist info
        cacheTrack(`artist:${artistId}`, {
          name: artistData.name,
          thumbnail: upgradeArtworkUrl(item.thumbnail || item.avatar),
          uploaderUrl: item.url
        });
        
        artists.push(artistData);
      } else if (item.type === 'playlist' && playlists.length < limit) {
        // Playlist or album
        const playlistId = item.url.replace('/playlist?list=', '');
        const isAlbum = !!item.uploaderUrl; // Albums usually have uploader
        
        const playlistData = {
          id: playlistId,
          title: item.name || item.title || 'Unknown',
          creator: item.uploaderName || 'Various Artists',
          artworkURL: upgradeArtworkUrl(item.thumbnail),
          trackCount: item.videos || 0
        };
        
        // Cache playlist info
        cacheTrack(`playlist:${playlistId}`, {
          title: playlistData.title,
          creator: playlistData.creator,
          thumbnail: upgradeArtworkUrl(item.thumbnail),
          videoCount: item.videos
        });
        
        if (isAlbum) {
          albums.push({
            ...playlistData,
            artist: playlistData.creator,
            year: null
          });
        } else {
          playlists.push(playlistData);
        }
      }
    }
    
    return c.json({ tracks, albums, artists, playlists });
  } catch (e) {
    console.error('Search error:', e.message);
    return c.json({ 
      error: 'Search failed: ' + e.message,
      tracks: [], albums: [], artists: [], playlists: [] 
    }, 502);
  }
});

// Stream endpoint
app.get('/stream/:id', async (c) => {
  const videoId = c.req.param('id');
  
  // Check cache first
  const cached = getCachedTrack(videoId);
  
  try {
    // Get stream info from Piped
    const streamData = await pipedRequest('/streams/' + videoId);
    
    // Find best audio stream - Piped returns audioStreams array
    const audioStreams = streamData.audioStreams || [];
    
    if (!audioStreams.length) {
      return c.json({ error: 'No audio streams found' }, 404);
    }
    
    // Sort by bitrate to get best quality, prefer opus/webm format
    const bestAudio = audioStreams
      .filter(s => s.url && (s.mimeType?.includes('audio/webm') || s.mimeType?.includes('audio/mp4')))
      .sort((a, b) => {
        const aBitrate = parseInt(a.bitrate || '0') || 0;
        const bBitrate = parseInt(b.bitrate || '0') || 0;
        // Prefer opus (webm) format when bitrates are similar
        const aIsOpus = a.mimeType?.includes('webm') ? 1 : 0;
        const bIsOpus = b.mimeType?.includes('webm') ? 1 : 0;
        return (bBitrate + aIsOpus * 1000) - (aBitrate + bIsOpus * 1000);
      })[0] || audioStreams[0];
    
    if (!bestAudio || !bestAudio.url) {
      return c.json({ error: 'No audio stream URL found' }, 404);
    }
    
    // Update cache with title/artist from stream data if available
    if (streamData.title || streamData.uploader) {
      cacheTrack(videoId, {
        title: streamData.title || cached?.title || 'Unknown',
        artist: streamData.uploader || cached?.artist || 'Unknown Artist'
      });
    }
    
    // Determine format from mimeType - Piped provides opus in webm container
    let format = 'opus';
    if (bestAudio.mimeType?.includes('mp4')) format = 'm4a';
    else if (bestAudio.mimeType?.includes('webm')) format = 'opus';
    
    // Calculate quality from bitrate
    const bitrateKbps = Math.floor(parseInt(bestAudio.bitrate || '160000') / 1000);
    const quality = bitrateKbps > 0 ? `${bitrateKbps}kbps` : '160kbps';
    
    return c.json({
      url: bestAudio.url,
      format: format,
      quality: quality
    });
  } catch (e) {
    console.error('Stream error:', e.message);
    return c.json({ error: 'Stream resolution failed: ' + e.message }, 502);
  }
});

// Album endpoint - returns album/playlist tracks
app.get('/album/:id', async (c) => {
  const playlistId = c.req.param('id');
  
  try {
    // Get playlist info from Piped
    const playlistData = await pipedRequest('/playlist', { list: playlistId });
    
    const tracks = [];
    const items = playlistData.relatedStreams || [];
    
    for (const item of items) {
      // Only accept 'stream' type (music/audio) - exclude 'video' type
      if (item.type === 'stream') {
        const trackId = item.url.replace('/watch?v=', '');
        const trackData = {
          id: trackId,
          title: item.title || 'Unknown',
          artist: item.uploaderName || 'Unknown Artist',
          duration: parseDuration(item.duration),
          artworkURL: upgradeArtworkUrl(item.thumbnail),
          format: 'opus'
        };
        
        // Cache track metadata
        cacheTrack(trackId, {
          title: trackData.title,
          artist: trackData.artist,
          thumbnail: upgradeArtworkUrl(item.thumbnail)
        });
        
        tracks.push(trackData);
      }
    }
    
    return c.json({
      id: playlistId,
      title: playlistData.name || playlistData.title || 'Unknown Album',
      artist: playlistData.uploaderName || 'Various Artists',
      artworkURL: upgradeArtworkUrl(playlistData.thumbnail || playlistData.bannerUrl),
      year: null,
      trackCount: tracks.length,
      tracks: tracks
    });
  } catch (e) {
    console.error('Album error:', e.message);
    return c.json({ error: 'Album fetch failed: ' + e.message }, 502);
  }
});

// Artist endpoint - returns artist top tracks and albums
app.get('/artist/:id', async (c) => {
  const channelId = c.req.param('id');
  
  try {
    // Get channel info from Piped
    const channelData = await pipedRequest('/channel/' + channelId);
    
    const topTracks = [];
    const albums = [];
    
    // Process streams as top tracks - only 'stream' type (music/audio), exclude 'video'
    const videos = channelData.relatedStreams?.filter(i => i.type === 'stream') || [];
    for (const video of videos.slice(0, 10)) {
      const trackId = video.url.replace('/watch?v=', '');
      const trackData = {
        id: trackId,
        title: video.title || 'Unknown',
        artist: channelData.name || channelData.uploader || 'Unknown Artist',
        duration: parseDuration(video.duration),
        artworkURL: upgradeArtworkUrl(video.thumbnail),
        format: 'opus'
      };
      
      cacheTrack(trackId, {
        title: trackData.title,
        artist: trackData.artist,
        thumbnail: upgradeArtworkUrl(video.thumbnail)
      });
      
      topTracks.push(trackData);
    }
    
    // Process playlists as albums
    const playlists = channelData.relatedStreams?.filter(i => i.type === 'playlist') || [];
    for (const playlist of playlists.slice(0, 10)) {
      const playlistId = playlist.url.replace('/playlist?list=', '');
      albums.push({
        id: playlistId,
        title: playlist.name || playlist.title || 'Unknown',
        artist: channelData.name || channelData.uploader || 'Unknown Artist',
        artworkURL: upgradeArtworkUrl(playlist.thumbnail),
        trackCount: playlist.videos || 0,
        year: null
      });
    }
    
    return c.json({
      id: channelId,
      name: channelData.name || channelData.uploader || 'Unknown Artist',
      artworkURL: upgradeArtworkUrl(channelData.avatarUrl || channelData.thumbnail),
      bio: channelData.description || null,
      genres: [],
      topTracks: topTracks,
      albums: albums
    });
  } catch (e) {
    console.error('Artist error:', e.message);
    return c.json({ error: 'Artist fetch failed: ' + e.message }, 502);
  }
});

// Playlist endpoint - returns playlist tracks
app.get('/playlist/:id', async (c) => {
  const playlistId = c.req.param('id');
  
  try {
    // Get playlist info from Piped
    const playlistData = await pipedRequest('/playlist', { list: playlistId });
    
    const tracks = [];
    const items = playlistData.relatedStreams || [];
    
    for (const item of items) {
      // Only accept 'stream' type (music/audio) - exclude 'video' type
      if (item.type === 'stream') {
        const trackId = item.url.replace('/watch?v=', '');
        const trackData = {
          id: trackId,
          title: item.title || 'Unknown',
          artist: item.uploaderName || 'Unknown Artist',
          duration: parseDuration(item.duration),
          artworkURL: upgradeArtworkUrl(item.thumbnail),
          format: 'opus'
        };
        
        // Cache track metadata
        cacheTrack(trackId, {
          title: trackData.title,
          artist: trackData.artist,
          thumbnail: upgradeArtworkUrl(item.thumbnail)
        });
        
        tracks.push(trackData);
      }
    }
    
    return c.json({
      id: playlistId,
      title: playlistData.name || playlistData.title || 'Unknown Playlist',
      description: playlistData.description || null,
      artworkURL: upgradeArtworkUrl(playlistData.thumbnail || playlistData.bannerUrl),
      creator: playlistData.uploaderName || 'Piped',
      tracks: tracks
    });
  } catch (e) {
    console.error('Playlist error:', e.message);
    return c.json({ error: 'Playlist fetch failed: ' + e.message }, 502);
  }
});

// Health check endpoint (optional)
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    instances: PIPED_INSTANCES.length,
    cachedTracks: TRACK_CACHE.size
  });
});

export default app;
