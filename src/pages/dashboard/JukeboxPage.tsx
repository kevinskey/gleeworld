// Jukebox — the Command Center listening surface.
//
// Replaced the SoundCloud widget page (2026-10-05): the catalog now lives in
// our own bucket (gw_jukebox_tracks rows pointing at Spaces CDN files), so
// playback is a plain <audio> element — no SoundCloud rate limits, no
// preview traps, and playlists are curated in-app and shared with members
// through gw_jukebox_playlist_shares, the same role/class/email model the
// SoundCloud page used.
//
// Layout is modeled on iTunes (Kevin, 2026-10-05): a transport bar across
// the top with the "LCD" now-playing readout in the middle and search on the
// right; below it a source list of playlists on the left and the song table
// filling the rest.
//
// Below lg the iTunes layout does not survive a phone (Kevin, 2026-12-10:
// the song table truncated every title to "You …" and once you scrolled the
// picker away there was no way to tell which playlist you were in; "mimic
// the Apple Music UI"). Phones and tablets get the Apple Music arrangement
// of the same state: the playlist name as a large sticky title that is also
// the picker, Play / Shuffle pills under it, artwork-style song rows with
// the title on top and time · date underneath, a mini player docked above
// the tab bar, and a full Now Playing sheet when you tap the mini player.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { DashboardPageShell } from '@/components/dashboard/DashboardPageShell';
import { UniversalLayout } from '@/components/layout/UniversalLayout';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { useBrandingSettings } from '@/hooks/useBrandingSettings';
import { useUserRole } from '@/hooks/useUserRole';
import {
  Music, ListMusic, Loader2, Share2, Search, X, Play, Pause,
  SkipBack, SkipForward, Shuffle, Volume2, Plus, MoreHorizontal, Trash2,
  ChevronDown, ArrowUpDown, Check,
} from 'lucide-react';
import {
  Drawer, DrawerContent, DrawerDescription, DrawerTitle,
} from '@/components/ui/drawer';
import { toast } from 'sonner';
import { JukeboxShareDialog, type SharableJukeboxPlaylist } from '@/components/jukebox/JukeboxShareDialog';
import {
  visiblePlaylists, sharesByPlaylist, describeShare, formatDuration,
  type JukeboxShare,
} from '@/lib/jukebox/shares';

interface Track {
  id: string;
  title: string;
  upload_date: string | null;
  duration_ms: number | null;
}

interface Playlist {
  id: string;
  title: string;
}

interface PlaylistTrackRow {
  playlist_id: string;
  track_id: string;
  position: number;
}

/** Which list the table shows: the whole library or one playlist. */
type Source = { kind: 'library' } | { kind: 'playlist'; id: string };

type SortCol = 'title' | 'duration_ms' | 'upload_date';

const SOFT_CARD = 'border-0 bg-card';
const SOFT_CARD_STYLE: React.CSSProperties = { boxShadow: 'var(--shadow-card)' };

// Playlist rail sizing (lg+). Clamped so a drag can't bury the song table
// or collapse the rail below a readable row.
const RAIL_MIN = 220;
const RAIL_MAX = 560;
const RAIL_DEFAULT = 340;

/** m:ss readout for the LCD clock. */
function clock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const t = Math.floor(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** "Feb 12, 2015" from the YYYY-MM-DD upload_date. The raw ISO string is
 *  kept for sorting; this is only how it reads. */
function formatUploadDate(iso: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "45 min" / "1 hr 12 min" for a list's total length. */
function formatTotal(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** Apple-Music-style "now playing" bars for the active row's artwork. */
function PlayingBars() {
  return (
    <span className="flex items-end gap-0.5 h-4" aria-hidden>
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="w-1 h-full origin-bottom bg-primary animate-equalizer"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

const SORT_LABELS: Record<SortCol, string> = {
  title: 'Name',
  duration_ms: 'Time',
  upload_date: 'Date added',
};

export default function JukeboxPage() {
  const { settings } = useBrandingSettings();
  const { isAdmin, isSuperAdmin } = useUserRole();
  const canManage = isAdmin() || isSuperAdmin();
  const qc = useQueryClient();

  const [source, setSource] = useState<Source>({ kind: 'library' });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ col: SortCol; dir: 1 | -1 }>({ col: 'upload_date', dir: -1 });
  const [sharing, setSharing] = useState<SharableJukeboxPlaylist | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [deleting, setDeleting] = useState<Playlist | null>(null);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);

  // ----- data ---------------------------------------------------------
  // RLS gates the rows (20261005150000): an admin gets the whole library, a
  // member gets only tracks that sit in a playlist shared with them — so
  // "All songs" below is each person's shared universe, not the catalog.
  const { data: tracks = [], isLoading } = useQuery<Track[]>({
    queryKey: ['jukebox-tracks'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_jukebox_tracks')
        // audio_url deliberately not selected: streams go through the
        // jukebox-track-url function, and the page should never hold a
        // direct file URL a member could lift.
        .select('id, title, upload_date, duration_ms')
        .order('upload_date', { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as unknown as Track[];
    },
  });

  const { data: playlists = [] } = useQuery<Playlist[]>({
    queryKey: ['jukebox-playlists'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_jukebox_playlists')
        .select('id, title')
        .order('title');
      if (error) throw error;
      return (data ?? []) as unknown as Playlist[];
    },
  });

  const { data: shares = [] } = useQuery<JukeboxShare[]>({
    queryKey: ['jukebox-shares'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_jukebox_playlist_shares')
        .select('id, playlist_id, playlist_title, share_type, target_role, course_id, invited_email, revoked_at')
        .is('revoked_at', null);
      if (error) throw error;
      return (data ?? []) as unknown as JukeboxShare[];
    },
  });

  // Membership rows for every visible playlist in one query: the counts on
  // the source list need all of them anyway, and 549 tracks × a handful of
  // playlists is small enough that per-playlist refetching would just add
  // spinners.
  const { data: playlistTracks = [] } = useQuery<PlaylistTrackRow[]>({
    queryKey: ['jukebox-playlist-tracks'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_jukebox_playlist_tracks')
        .select('playlist_id, track_id, position');
      if (error) throw error;
      return (data ?? []) as unknown as PlaylistTrackRow[];
    },
  });

  const shareMap = useMemo(() => sharesByPlaylist(shares), [shares]);
  const visible = useMemo(
    () => visiblePlaylists(playlists, shares, canManage),
    [playlists, shares, canManage],
  );
  const membership = useMemo(() => {
    const m = new Map<string, PlaylistTrackRow[]>();
    for (const r of playlistTracks) {
      const list = m.get(r.playlist_id);
      if (list) list.push(r);
      else m.set(r.playlist_id, [r]);
    }
    for (const list of m.values()) list.sort((a, b) => a.position - b.position);
    return m;
  }, [playlistTracks]);

  // ----- the visible song list ----------------------------------------
  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const sourceTracks = useMemo(() => {
    if (source.kind === 'library') return tracks;
    return (membership.get(source.id) ?? [])
      .map((r) => trackById.get(r.track_id))
      .filter((t): t is Track => !!t);
  }, [source, tracks, membership, trackById]);

  const sourceLabel = source.kind === 'library'
    ? (canManage ? 'All songs' : 'Shared with me')
    : (visible.find((p) => p.id === source.id)?.title ?? 'Playlist');

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const filtered = q ? sourceTracks.filter((t) => t.title.toLowerCase().includes(q)) : sourceTracks;
    const { col, dir } = sort;
    return [...filtered].sort((a, b) => {
      const av = a[col] ?? '';
      const bv = b[col] ?? '';
      return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
    });
  }, [sourceTracks, q, sort]);

  // ----- playback ------------------------------------------------------
  const audioRef = useRef<HTMLAudioElement>(null);
  // The queue is the table as it looked when play started, so later searches
  // and re-sorts don't yank the running order out from under the listener.
  const [queue, setQueue] = useState<Track[]>([]);
  // Name of the list the queue was taken from, so the now-playing strip can
  // say "from Spring tour" even after the listener browses elsewhere.
  const [queueLabel, setQueueLabel] = useState('');
  const [current, setCurrent] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [volume, setVolume] = useState(() => {
    const v = Number(localStorage.getItem('gw-jukebox-volume'));
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.8;
  });

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    localStorage.setItem('gw-jukebox-volume', String(volume));
  }, [volume]);

  // ----- resizable playlist rail (lg+ only; stacked below lg) ----------
  const [railWidth, setRailWidth] = useState(() => {
    const v = Number(localStorage.getItem('gw-jukebox-rail-width'));
    return Number.isFinite(v) ? Math.min(RAIL_MAX, Math.max(RAIL_MIN, v)) : RAIL_DEFAULT;
  });
  const railDrag = useRef<{ startX: number; startW: number } | null>(null);
  const onRailHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    railDrag.current = { startX: e.clientX, startW: railWidth };
  };
  const onRailHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!railDrag.current) return;
    const w = railDrag.current.startW + (e.clientX - railDrag.current.startX);
    setRailWidth(Math.min(RAIL_MAX, Math.max(RAIL_MIN, w)));
  };
  const onRailHandleUp = () => {
    if (!railDrag.current) return;
    railDrag.current = null;
    setRailWidth((w) => {
      localStorage.setItem('gw-jukebox-rail-width', String(w));
      return w;
    });
  };

  // One sample of silence. Played synchronously inside the click handler so
  // the browser marks the element user-activated BEFORE the async signed-URL
  // round trip — without this, autoplay policy (Safari always, Chrome on a
  // fresh site) rejects the real play() because the gesture has expired by
  // the time the URL arrives, and the player sits at 0:00 forever.
  const SILENT_WAV =
    'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
  const unlocked = useRef(false);

  const play = (track: Track, fromList: Track[] = shown) => {
    const el = audioRef.current;
    if (el && !unlocked.current) {
      el.src = SILENT_WAV;
      void el.play().catch(() => undefined);
      unlocked.current = true;
    }
    setQueue(fromList);
    setQueueLabel(sourceLabel);
    setCurrent(track);
    setPlaying(true);
  };

  // The bucket is private (members must not be able to download the files),
  // so playback streams through a short-lived presigned URL minted per track
  // by the jukebox-track-url function — which checks the caller's own RLS
  // view before signing. Cached until shortly before expiry so replays and
  // queue loops don't round-trip.
  const signedUrls = useRef(new Map<string, { url: string; expiresAt: number }>());
  const resolveStreamUrl = async (trackId: string): Promise<string> => {
    const hit = signedUrls.current.get(trackId);
    if (hit && hit.expiresAt > Date.now()) return hit.url;
    const { data, error } = await supabase.functions.invoke('jukebox-track-url', {
      body: { trackId },
    });
    if (error) throw error;
    const payload = data as { url?: string; error?: string; expires_in?: number };
    if (!payload?.url) throw new Error(payload?.error ?? 'No stream URL');
    signedUrls.current.set(trackId, {
      url: payload.url,
      // 5-minute safety margin: a URL handed to <audio> right before expiry
      // would die on the first seek.
      expiresAt: Date.now() + ((payload.expires_in ?? 3600) - 300) * 1000,
    });
    return payload.url;
  };

  // One element, re-pointed per track. Autoplay after a user gesture is
  // fine; the stale check handles a fast next-next skipping past a slow sign.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !current) return;
    let stale = false;
    void resolveStreamUrl(current.id)
      .then((url) => {
        if (stale) return;
        el.src = url;
        return el.play();
      })
      .catch(() => {
        if (!stale) {
          setPlaying(false);
          toast.error("Couldn't play that song. Please try again.");
        }
      });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  useEffect(() => {
    if (!current || !('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.title,
      artist: settings.org_name ?? '',
    });
  }, [current, settings.org_name]);

  const step = (dir: 1 | -1) => {
    if (!current || queue.length === 0) return;
    const i = queue.findIndex((t) => t.id === current.id);
    let next: Track | undefined;
    if (shuffle && queue.length > 1) {
      do { next = queue[Math.floor(Math.random() * queue.length)]; }
      while (next && next.id === current.id);
    } else {
      next = queue[(i + dir + queue.length) % queue.length];
    }
    if (next) { setCurrent(next); setPlaying(true); }
  };

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (!current) {
      if (shown.length > 0) play(shown[0]);
      return;
    }
    if (el.paused) { el.play().catch(() => undefined); setPlaying(true); }
    else { el.pause(); setPlaying(false); }
  };

  // ----- playlist management (admins) ----------------------------------
  const createPlaylist = async () => {
    const title = newTitle.trim();
    if (!title) return;
    const { error } = await supabase.from('gw_jukebox_playlists').insert({ title } as never);
    if (error) { toast.error(error.message); return; }
    setNewTitle('');
    setCreating(false);
    await qc.invalidateQueries({ queryKey: ['jukebox-playlists'] });
  };

  const deletePlaylist = async (p: Playlist) => {
    const { error } = await supabase.from('gw_jukebox_playlists').delete().eq('id', p.id);
    if (error) { toast.error(error.message); return; }
    if (source.kind === 'playlist' && source.id === p.id) setSource({ kind: 'library' });
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['jukebox-playlists'] }),
      qc.invalidateQueries({ queryKey: ['jukebox-playlist-tracks'] }),
      qc.invalidateQueries({ queryKey: ['jukebox-shares'] }),
    ]);
  };

  const addToPlaylist = async (track: Track, playlistId: string) => {
    const pos = (membership.get(playlistId)?.length ?? 0) + 1;
    const { error } = await supabase.from('gw_jukebox_playlist_tracks').insert({
      playlist_id: playlistId, track_id: track.id, position: pos,
    } as never);
    if (error) {
      toast[error.code === '23505' ? 'info' : 'error'](
        error.code === '23505' ? 'Already in that playlist' : error.message,
      );
      return;
    }
    await qc.invalidateQueries({ queryKey: ['jukebox-playlist-tracks'] });
  };

  const removeFromPlaylist = async (track: Track, playlistId: string) => {
    const { error } = await supabase
      .from('gw_jukebox_playlist_tracks')
      .delete()
      .eq('playlist_id', playlistId)
      .eq('track_id', track.id);
    if (error) { toast.error(error.message); return; }
    await qc.invalidateQueries({ queryKey: ['jukebox-playlist-tracks'] });
  };

  // ----- UI -------------------------------------------------------------
  const sortHeader = (col: SortCol, label: string, extra = '') => (
    <TableHead
      className={`cursor-pointer select-none whitespace-nowrap ${extra}`}
      aria-sort={sort.col === col ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
      onClick={() => setSort((s) => ({ col, dir: s.col === col ? (s.dir === 1 ? -1 : 1) : 1 }))}
    >
      {label}{sort.col === col ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </TableHead>
  );

  // "Yo Player" is the product name (Kevin, 2026-10-06: "Change this Name to
  // Yo Player and change the font to something in script") — it deliberately
  // does NOT derive from org_name the way the old "<org> Player" title did.
  const playerTitle = 'Yo Player';
  const currentPlaylistTitle = source.kind === 'playlist' ? sourceLabel : null;

  const seekTo = (pct: number) => {
    const el = audioRef.current;
    if (el && durationSec) el.currentTime = (pct / 100) * durationSec;
  };

  const rowActions = (t: Track) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9 lg:h-7 lg:w-7"
          aria-label={`Actions for ${t.title}`}>
          <MoreHorizontal className="w-4 h-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Add to playlist</DropdownMenuLabel>
        {playlists.length === 0 && (
          <DropdownMenuItem disabled>No playlists yet</DropdownMenuItem>
        )}
        {playlists.map((p) => (
          <DropdownMenuItem key={p.id} onClick={() => void addToPlaylist(t, p.id)}>
            <ListMusic className="w-4 h-4 mr-2" /> {p.title}
          </DropdownMenuItem>
        ))}
        {source.kind === 'playlist' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => void removeFromPlaylist(t, source.id)}
            >
              <Trash2 className="w-4 h-4 mr-2" /> Remove from this playlist
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const sourceTotal = useMemo(
    () => formatTotal(sourceTracks.reduce((sum, t) => sum + (t.duration_ms ?? 0), 0)),
    [sourceTracks],
  );

  // The Apple Music "Play" pill: resume if this list is already what is
  // playing, otherwise start it from the top.
  const playList = () => {
    if (current && queueLabel === sourceLabel) { toggle(); return; }
    if (shown.length > 0) play(shown[0]);
  };
  const shuffleList = () => {
    if (shown.length === 0) return;
    setShuffle(true);
    play(shown[Math.floor(Math.random() * shown.length)]);
  };

  const emptyMessage = q
    ? `Nothing matches “${query.trim()}”.`
    : source.kind === 'playlist'
      ? (canManage ? 'This playlist is empty — add songs from All songs.' : 'This playlist is empty.')
      : (canManage ? 'No songs in the library yet.' : 'No music has been shared with you yet.');

  return (
    <UniversalLayout showHeader={false} showFooter={false}>
      <DashboardShell>
        <DashboardPageShell
          title={playerTitle}
          titleClassName="font-script !text-[1.9rem] sm:!text-[2.6rem]"
          // Fills the scroll area so the sticky mini player at the end of
          // the page docks to the bottom even when a playlist is short, and
          // drops the shell's bottom padding below lg so the bar sits flush
          // against the tab bar when the list is scrolled to its end.
          className="min-h-full flex flex-col pb-0 lg:pb-10"
          subtitle={canManage
            ? `${tracks.length} songs in the library, streamed from your own archive.`
            : `${tracks.length} song${tracks.length === 1 ? '' : 's'} shared with you.`}
        >
          <audio
            ref={audioRef}
            onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDurationSec(e.currentTarget.duration || 0)}
            onEnded={() => step(1)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />

          {/* -------- transport bar: controls | LCD | volume + search ----
              lg+ only. Phones get the sticky strip further down instead:
              this bar wraps onto three lines on a 390px screen and then
              scrolls out of view the moment you look at the songs. */}
          <Card className={`${SOFT_CARD} mb-4 hidden lg:block`} style={SOFT_CARD_STYLE}>
            <CardContent className="p-3 flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon" aria-label="Previous song"
                  disabled={!current} onClick={() => step(-1)}>
                  <SkipBack className="w-5 h-5" />
                </Button>
                <Button variant="default" size="icon" className="rounded-full h-11 w-11"
                  aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
                  {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
                </Button>
                <Button variant="ghost" size="icon" aria-label="Next song"
                  disabled={!current} onClick={() => step(1)}>
                  <SkipForward className="w-5 h-5" />
                </Button>
                <Button
                  variant={shuffle ? 'secondary' : 'ghost'} size="icon"
                  aria-label="Shuffle" aria-pressed={shuffle}
                  onClick={() => setShuffle((s) => !s)}
                >
                  <Shuffle className="w-4 h-4" />
                </Button>
              </div>

              {/* The iTunes "LCD": title on top, elapsed — scrubber —
                  remaining underneath. bg-muted keeps it a readout, not a
                  card, under any tenant theme. */}
              <div className="flex-1 min-w-[220px] border bg-muted/50 px-4 py-2 text-center">
                {current ? (
                  <>
                    <div className="text-sm font-medium truncate">{current.title}</div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-xs tabular-nums text-muted-foreground w-10 text-right">
                        {clock(elapsed)}
                      </span>
                      <Slider
                        value={[durationSec ? (elapsed / durationSec) * 100 : 0]}
                        max={100} step={0.1} aria-label="Seek"
                        className="flex-1"
                        onValueChange={([v]) => seekTo(v)}
                      />
                      <span className="text-xs tabular-nums text-muted-foreground w-12 text-left">
                        −{clock(Math.max(0, durationSec - elapsed))}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-center gap-2 py-2 text-muted-foreground">
                    <Music className="w-4 h-4" />
                    <span className="text-sm">Not playing</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 w-36">
                <Volume2 className="w-4 h-4 text-muted-foreground shrink-0" />
                <Slider
                  value={[volume * 100]} max={100} step={1} aria-label="Volume"
                  onValueChange={([v]) => setVolume(v / 100)}
                />
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search songs…"
                  aria-label="Search songs"
                  className="pl-9 pr-8 h-9"
                />
                {query && (
                  <button
                    type="button" onClick={() => setQuery('')} aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full flex items-center justify-center text-muted-foreground hover:bg-accent transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* -------- phone / tablet header (below lg) --------------------
              Apple Music's playlist screen: the list's name is the large
              title (here it is also the picker — tap it to switch lists),
              a "12 songs · 45 min" line, then Play and Shuffle pills. The
              title row is sticky inside the shell's scrolling <main>, the
              way Apple Music's nav bar keeps the playlist name once the
              header scrolls away, so you always know which list this is. */}
          <div className="lg:hidden">
            {/* -top / pt pairs cancel DashboardShell's main pt-3 sm:pt-4:
                sticky edges are measured from the scroll container's content
                box, so a plain top-0 would stop 12px short and let rows show
                through the gap above the title. */}
            <div className="sticky -top-3 sm:-top-4 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 pt-3 sm:pt-4 -mt-3 sm:-mt-4 pb-1 bg-background/95 backdrop-blur flex items-center gap-1">
              <Select
                value={source.kind === 'playlist' ? source.id : 'library'}
                onValueChange={(v) =>
                  setSource(v === 'library' ? { kind: 'library' } : { kind: 'playlist', id: v })}
              >
                <SelectTrigger
                  className="flex-1 min-w-0 h-11 border-0 bg-transparent px-0 shadow-none focus:ring-0 focus:ring-offset-0 focus-visible:ring-2 [&>svg:last-child]:hidden"
                  aria-label="Choose library or playlist"
                >
                  {/* A div, not a span: SelectTrigger line-clamps its child
                      span, which turns a flex row into a -webkit-box and
                      swallows the chevron. */}
                  <div className="flex items-center gap-1.5 min-w-0 text-left">
                    <span className="truncate text-2xl font-bold tracking-tight">{sourceLabel}</span>
                    <ChevronDown className="w-5 h-5 text-primary shrink-0" aria-hidden />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="library">
                    {canManage ? 'All songs' : 'Shared with me'} ({tracks.length})
                  </SelectItem>
                  {visible.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.title} ({membership.get(p.id)?.length ?? 0})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {canManage && (
                <Button variant="ghost" size="icon" className="h-11 w-11 text-primary"
                  aria-label="New playlist" onClick={() => setCreating(true)}>
                  <Plus className="w-5 h-5" />
                </Button>
              )}
              {/* Playlist actions fold into one menu, as in Apple Music, so
                  the name keeps the row. */}
              {canManage && source.kind === 'playlist' && currentPlaylistTitle && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-11 w-11 text-primary"
                      aria-label={`Actions for ${currentPlaylistTitle}`}>
                      <MoreHorizontal className="w-5 h-5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setSharing({ id: source.id, title: currentPlaylistTitle })}>
                      <Share2 className="w-4 h-4 mr-2" /> Share playlist
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => {
                        const p = visible.find((x) => x.id === source.id);
                        if (p) setDeleting(p);
                      }}
                    >
                      <Trash2 className="w-4 h-4 mr-2" /> Delete playlist
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            <p className="text-sm text-muted-foreground">
              {sourceTracks.length} song{sourceTracks.length === 1 ? '' : 's'}
              {sourceTotal ? ` · ${sourceTotal}` : ''}
              {source.kind === 'playlist' && canManage && (shareMap.get(source.id)?.length ?? 0) > 0
                ? ` · Shared with ${(shareMap.get(source.id) ?? []).map((x) => describeShare(x)).join(', ')}`
                : ''}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <Button
                variant="secondary" size="lg"
                className="h-11 rounded-full font-semibold text-primary"
                disabled={shown.length === 0}
                onClick={playList}
              >
                {current && queueLabel === sourceLabel && playing
                  ? <><Pause className="w-4 h-4 mr-2" /> Pause</>
                  : <><Play className="w-4 h-4 mr-2" /> Play</>}
              </Button>
              <Button
                variant="secondary" size="lg"
                className="h-11 rounded-full font-semibold text-primary"
                disabled={shown.length === 0}
                onClick={shuffleList}
              >
                <Shuffle className="w-4 h-4 mr-2" /> Shuffle
              </Button>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find in this list"
                  aria-label="Search songs"
                  className="pl-9 pr-10 h-11 rounded-full border-0 bg-muted"
                />
                {query && (
                  <button
                    type="button" onClick={() => setQuery('')} aria-label="Clear search"
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full flex items-center justify-center text-muted-foreground hover:bg-accent transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {/* Sorting lives in the table headers on desktop; here it is a
                  menu so a phone keeps it without a header row. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0 rounded-full bg-muted text-primary"
                    aria-label={`Sort by ${SORT_LABELS[sort.col]}, ${sort.dir === 1 ? 'ascending' : 'descending'}`}>
                    <ArrowUpDown className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                  {(Object.keys(SORT_LABELS) as SortCol[]).map((col) => (
                    <DropdownMenuItem
                      key={col}
                      onClick={() => setSort((x) => ({ col, dir: x.col === col ? (x.dir === 1 ? -1 : 1) : (col === 'upload_date' ? -1 : 1) }))}
                    >
                      <span className="w-4 mr-2 inline-flex justify-center">
                        {sort.col === col && <Check className="w-4 h-4" aria-hidden />}
                      </span>
                      {SORT_LABELS[col]}
                      {sort.col === col && (
                        <span className="ml-auto pl-3 text-xs text-muted-foreground">
                          {sort.dir === 1 ? 'A → Z' : 'Z → A'}
                        </span>
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* -------- source list | song table --------------------------- */}
          <div
            className="grid gap-4 lg:gap-2 lg:grid-cols-[var(--rail-w)_10px_minmax(0,1fr)] items-start mb-6 lg:mb-0"
            style={{ '--rail-w': `${railWidth}px` } as React.CSSProperties}
          >
            <Card className={`hidden lg:block ${SOFT_CARD}`} style={SOFT_CARD_STYLE}>
              <CardContent className="p-2">
                <p className="px-2 pt-1 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Library
                </p>
                <SourceRow
                  icon={<Music className="w-4 h-4" />}
                  label={canManage ? 'All songs' : 'Shared with me'}
                  count={tracks.length}
                  active={source.kind === 'library'}
                  onClick={() => setSource({ kind: 'library' })}
                />
                <div className="flex items-center justify-between px-2 pt-3 pb-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Playlists
                  </p>
                  {canManage && (
                    <button
                      type="button" aria-label="New playlist"
                      onClick={() => setCreating(true)}
                      className="h-6 w-6 flex items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {visible.length === 0 && (
                  <p className="px-2 pb-2 text-xs text-muted-foreground">
                    {canManage ? 'None yet — make one with +.' : 'No playlists have been shared with you yet.'}
                  </p>
                )}
                {visible.map((p) => (
                  <SourceRow
                    key={p.id}
                    icon={<ListMusic className="w-4 h-4" />}
                    label={p.title}
                    count={membership.get(p.id)?.length ?? 0}
                    active={source.kind === 'playlist' && source.id === p.id}
                    onClick={() => setSource({ kind: 'playlist', id: p.id })}
                    sharedWith={canManage && (shareMap.get(p.id)?.length ?? 0) > 0
                      ? (shareMap.get(p.id) ?? []).map((s) => describeShare(s)).join(', ')
                      : undefined}
                    actions={canManage ? (
                      <>
                        <button
                          type="button" aria-label={`Share ${p.title}`}
                          className="h-7 w-7 flex items-center justify-center text-muted-foreground hover:text-foreground"
                          onClick={(e) => { e.stopPropagation(); setSharing({ id: p.id, title: p.title }); }}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button" aria-label={`Delete ${p.title}`}
                          className="h-7 w-7 flex items-center justify-center text-muted-foreground hover:text-destructive"
                          onClick={(e) => { e.stopPropagation(); setDeleting(p); }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : undefined}
                  />
                ))}
              </CardContent>
            </Card>

            {/* Drag to resize the rail. Self-stretching hit area with a 1px
                line in the middle; arrow keys work too. */}
            <div
              role="separator" aria-orientation="vertical" aria-label="Resize playlist list"
              tabIndex={0}
              className="hidden lg:flex self-stretch items-stretch justify-center cursor-col-resize touch-none group/handle outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onPointerDown={onRailHandleDown}
              onPointerMove={onRailHandleMove}
              onPointerUp={onRailHandleUp}
              onPointerCancel={onRailHandleUp}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                setRailWidth((w) => {
                  const next = Math.min(RAIL_MAX, Math.max(RAIL_MIN, w + (e.key === 'ArrowRight' ? 16 : -16)));
                  localStorage.setItem('gw-jukebox-rail-width', String(next));
                  return next;
                });
              }}
            >
              <div className="w-px bg-border group-hover/handle:bg-primary group-focus-visible/handle:bg-primary transition-colors" />
            </div>

            <Card className={`${SOFT_CARD} overflow-hidden`} style={SOFT_CARD_STYLE}>
              <CardContent className="p-0">
                {isLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground py-10 justify-center">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading the library…
                  </div>
                ) : shown.length === 0 ? (
                  <div className="py-10 px-4 text-center text-sm text-muted-foreground">
                    {emptyMessage}
                  </div>
                ) : (
                  <>
                  {/* Phone / tablet rows, Apple Music style: a square
                      artwork tile (we have no cover art, so it carries the
                      note — or the moving bars when the row is playing),
                      the title on top with time · date underneath, and a
                      hairline that starts after the tile. */}
                  <ul className="lg:hidden" aria-label={`${sourceLabel} songs`}>
                    {shown.map((t) => {
                      const active = current?.id === t.id;
                      const meta = [formatDuration(t.duration_ms), formatUploadDate(t.upload_date)]
                        .filter(Boolean).join(' · ');
                      return (
                        <li key={t.id} className="group flex items-center pl-4">
                          <button
                            type="button"
                            onClick={() => (active ? toggle() : play(t))}
                            aria-current={active ? 'true' : undefined}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          >
                            <span className={`my-1.5 w-12 h-12 shrink-0 flex items-center justify-center ${
                              active ? 'bg-primary/10' : 'bg-muted'
                            }`}>
                              {active
                                ? (playing
                                    ? <PlayingBars />
                                    : <Pause className="w-5 h-5 text-primary" aria-label="Paused" />)
                                : <Music className="w-5 h-5 text-muted-foreground" aria-hidden />}
                            </span>
                            <span className="min-w-0 flex-1 py-3 border-b border-border group-last:border-b-0">
                              <span className={`block text-base leading-tight line-clamp-2 ${active ? 'text-primary' : ''}`}>
                                {t.title}
                              </span>
                              {meta && (
                                <span className="block mt-0.5 text-xs tabular-nums text-muted-foreground truncate">{meta}</span>
                              )}
                            </span>
                          </button>
                          <span className="self-stretch flex items-center pr-2 border-b border-border group-last:border-b-0">
                            {canManage
                              ? rowActions(t)
                              : <span className="w-2" aria-hidden />}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="hidden lg:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10 text-right">#</TableHead>
                          {sortHeader('title', 'Name')}
                          {sortHeader('duration_ms', 'Time', 'w-20 text-right')}
                          {sortHeader('upload_date', 'Date', 'w-28')}
                          {canManage && <TableHead className="w-12" aria-label="Row actions" />}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {shown.map((t, i) => {
                          const active = current?.id === t.id;
                          return (
                            <TableRow
                              key={t.id}
                              className={`cursor-pointer ${active ? 'bg-primary/10' : ''}`}
                              onClick={() => play(t)}
                              aria-current={active ? 'true' : undefined}
                            >
                              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                {active
                                  ? (playing
                                      ? <Volume2 className="w-4 h-4 inline text-primary" aria-label="Now playing" />
                                      : <Pause className="w-4 h-4 inline text-primary" aria-label="Paused" />)
                                  : i + 1}
                              </TableCell>
                              <TableCell className="max-w-0 w-full">
                                <span className={`block truncate text-sm ${active ? 'font-medium text-primary' : ''}`}>
                                  {t.title}
                                </span>
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                {formatDuration(t.duration_ms)}
                              </TableCell>
                              <TableCell className="text-xs tabular-nums text-muted-foreground whitespace-nowrap">
                                {formatUploadDate(t.upload_date)}
                              </TableCell>
                              {canManage && (
                                <TableCell onClick={(e) => e.stopPropagation()}>
                                  {rowActions(t)}
                                </TableCell>
                              )}
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {currentPlaylistTitle && (
            <p className="hidden lg:block mt-2 text-xs text-muted-foreground">
              Showing “{currentPlaylistTitle}”.
            </p>
          )}

          {/* -------- mini player (below lg) ------------------------------
              Docked above the tab bar like Apple Music's: artwork, title,
              play/pause, next. Tap anywhere else on it for the full Now
              Playing sheet. Sticky at the end of the page rather than
              fixed so it never covers the sidebar on a tablet. bottom-0 is
              already above the tab bar: sticky edges are measured from the
              scroll container's content box, and DashboardShell's main
              pads the bar's height below that.
              The page shell drops its bottom padding below lg (see its
              className) so the bar sits flush when the list is scrolled to
              its end. The inner pr-12 keeps the next button clear of the
              assistant mic that floats at the right edge. */}
          {current && (
            <div className="lg:hidden sticky bottom-0 z-20 mt-auto -mx-4 sm:-mx-6">
              <div
                className="relative flex items-center gap-3 py-2 pl-3 sm:pl-5 pr-12 bg-card border-t border-border"
                style={{ boxShadow: 'var(--shadow-hover)' }}
              >
                <div
                  className="absolute left-0 top-0 h-0.5 bg-primary"
                  style={{ width: `${durationSec ? (elapsed / durationSec) * 100 : 0}%` }}
                  aria-hidden
                />
                <button
                  type="button"
                  onClick={() => setNowPlayingOpen(true)}
                  aria-label={`Now playing: ${current.title}. Open player`}
                  className="flex-1 min-w-0 flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="w-10 h-10 shrink-0 flex items-center justify-center bg-primary/10">
                    {playing ? <PlayingBars /> : <Music className="w-5 h-5 text-primary" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">{current.title}</span>
                    <span className="block text-xs text-muted-foreground truncate">{queueLabel}</span>
                  </span>
                </button>
                <Button variant="ghost" size="icon" className="h-11 w-11"
                  aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
                  {playing ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 ml-0.5" />}
                </Button>
                <Button variant="ghost" size="icon" className="h-11 w-11"
                  aria-label="Next song" onClick={() => step(1)}>
                  <SkipForward className="w-6 h-6" />
                </Button>
              </div>
            </div>
          )}

          <Drawer open={nowPlayingOpen} onOpenChange={setNowPlayingOpen}>
            <DrawerContent className="lg:hidden">
              <div className="px-6 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col items-center">
                <div className="w-full max-w-[280px] aspect-square flex items-center justify-center bg-primary/10"
                  style={{ boxShadow: 'var(--shadow-card)' }}>
                  <Music className="w-20 h-20 text-primary" aria-hidden />
                </div>
                <DrawerTitle className="mt-6 w-full text-center text-xl font-semibold truncate">
                  {current?.title ?? 'Not playing'}
                </DrawerTitle>
                <DrawerDescription className="mt-1 w-full text-center truncate">
                  {current ? `${shuffle ? 'Shuffling' : 'Playing from'} ${queueLabel}` : ''}
                </DrawerDescription>

                <div className="mt-6 w-full">
                  <Slider
                    value={[durationSec ? (elapsed / durationSec) * 100 : 0]}
                    max={100} step={0.1} aria-label="Seek"
                    onValueChange={([v]) => seekTo(v)}
                  />
                  <div className="mt-1.5 flex justify-between text-xs tabular-nums text-muted-foreground">
                    <span>{clock(elapsed)}</span>
                    <span>−{clock(Math.max(0, durationSec - elapsed))}</span>
                  </div>
                </div>

                <div className="mt-4 w-full flex items-center justify-between">
                  <Button
                    variant="ghost" size="icon"
                    className={`h-12 w-12 rounded-full ${shuffle ? 'bg-primary/10 text-primary' : 'text-muted-foreground'}`}
                    aria-label="Shuffle" aria-pressed={shuffle}
                    onClick={() => setShuffle((x) => !x)}
                  >
                    <Shuffle className="w-5 h-5" />
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="icon" className="h-14 w-14 rounded-full"
                      aria-label="Previous song" disabled={!current} onClick={() => step(-1)}>
                      <SkipBack className="w-8 h-8" />
                    </Button>
                    <Button variant="default" size="icon" className="h-16 w-16 rounded-full"
                      aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
                      {playing ? <Pause className="w-8 h-8" /> : <Play className="w-8 h-8 ml-1" />}
                    </Button>
                    <Button variant="ghost" size="icon" className="h-14 w-14 rounded-full"
                      aria-label="Next song" disabled={!current} onClick={() => step(1)}>
                      <SkipForward className="w-8 h-8" />
                    </Button>
                  </div>
                  <span className="w-12" aria-hidden />
                </div>
              </div>
            </DrawerContent>
          </Drawer>

          <JukeboxShareDialog
            playlist={sharing}
            open={!!sharing}
            onOpenChange={(v) => { if (!v) setSharing(null); }}
            shares={sharing ? (shareMap.get(sharing.id) ?? []) : []}
          />

          <Dialog open={creating} onOpenChange={setCreating}>
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>New playlist</DialogTitle>
              </DialogHeader>
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void createPlaylist(); }}
                placeholder="Playlist name"
                aria-label="Playlist name"
                autoFocus
              />
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreating(false)}>Cancel</Button>
                <Button disabled={!newTitle.trim()} onClick={() => void createPlaylist()}>
                  Create playlist
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <AlertDialog open={!!deleting} onOpenChange={(v) => { if (!v) setDeleting(null); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete “{deleting?.title}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  The playlist and who it was shared with go away. The songs stay in the library.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => { if (deleting) void deletePlaylist(deleting); setDeleting(null); }}
                >
                  Delete playlist
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DashboardPageShell>
      </DashboardShell>
    </UniversalLayout>
  );
}

function SourceRow({
  icon, label, count, active, onClick, sharedWith, actions,
}: {
  icon: React.ReactNode; label: string; count: number;
  active: boolean; onClick: () => void;
  /** Who this playlist is shared with; undefined = no indicator. */
  sharedWith?: string; actions?: React.ReactNode;
}) {
  return (
    <div
      role="button" tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      title={label}
      className={`group w-full flex items-center gap-2 px-2 py-2 text-left cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-ring outline-none ${
        active ? 'bg-primary/10 text-primary' : 'hover:bg-accent/50'
      }`}
    >
      <span className={active ? 'text-primary' : 'text-muted-foreground'}>{icon}</span>
      <span className="flex-1 min-w-0 flex items-center gap-1.5">
        <span className="truncate text-sm font-medium">{label}</span>
        {sharedWith && (
          <span title={`Shared with ${sharedWith}`} className="shrink-0 text-muted-foreground">
            <Share2 className="w-3 h-3" aria-label={`Shared with ${sharedWith}`} />
          </span>
        )}
      </span>
      <span className="w-7 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{count}</span>
      {actions && (
        /* Zero footprint until needed: the name keeps the full row width.
           The selected row always shows its actions (that's the touch path —
           tap to select, then act); other rows reveal them on hover/focus. */
        <span className={`items-center ${
          active ? 'flex' : 'hidden lg:group-hover:flex lg:group-focus-within:flex'
        }`}>
          {actions}
        </span>
      )}
    </div>
  );
}
