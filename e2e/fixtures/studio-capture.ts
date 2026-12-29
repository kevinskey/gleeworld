// Browser-only harness for the real recorder and storage code. No microphone
// hardware, real tenant, real credentials or production storage is accessed.
import { openMicRecorder } from '@/lib/studio/engine/recorder';
import { createSession, uploadAudioAsset, saveSession, loadSession } from '@/lib/studio/storage';
import { newAudioTrack, newId } from '@/lib/studio/defaults';
import { dahomeyEmbedded } from '@/lib/dahomeyEmbed';

const run = document.querySelector<HTMLButtonElement>('#run')!;
const result = document.querySelector<HTMLOutputElement>('#result')!;
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

run.disabled = false;
result.textContent = 'Ready';
run.onclick = async () => {
  run.disabled = true;
  let source: AudioContext | undefined;
  let recorder: Awaited<ReturnType<typeof openMicRecorder>> | undefined;
  try {
    assert(dahomeyEmbedded, 'Expected isolated embedded session');
    // Synthetic test signal at the real getUserMedia boundary. The downstream
    // Web Audio / PCM capture, WAV decode, upload and manifest logic is real.
    source = new AudioContext();
    await source.resume();
    const destination = source.createMediaStreamDestination();
    const osc = source.createOscillator();
    const gain = source.createGain();
    gain.gain.value = 0.15;
    osc.frequency.value = 330;
    osc.connect(gain).connect(destination);
    osc.start();
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true, value: async () => destination.stream,
    });
    recorder = await openMicRecorder({ captureWav: true });
    await recorder.start();
    await wait(1600);
    const blob = await recorder.stop();
    recorder.dispose();
    recorder = undefined;
    assert(destination.stream.getTracks().every(track => track.readyState === 'ended'), 'Recorder must stop input tracks');
    assert(blob.size > 44 && blob.type === 'audio/wav', 'Expected nonempty WAV');
    const buffer = await source.decodeAudioData(await blob.arrayBuffer());
    const samples = buffer.getChannelData(0);
    let energy = 0;
    for (const x of samples) energy += x * x;
    const rms = Math.sqrt(energy / samples.length);
    assert(buffer.duration > 0.5 && rms > 0.001, 'Captured signal must be audible and decodable');
    const tenantId = '10e3979f-ecdd-4d49-bb93-de8d4a148b27';
    const ownerUserId = '15846d26-741d-4584-951c-99adcda39071';
    const session = await createSession({ tenantId, ownerUserId, title: 'Synthetic embedded take' });
    const asset = await uploadAudioAsset({ tenantId, sessionId:session.id, file:blob, filename:'fixture.wav',duration_seconds:buffer.duration,sample_rate:buffer.sampleRate,channels:buffer.numberOfChannels });
    const track = newAudioTrack('Fixture microphone');
    track.clips.push({id:newId(),kind:'audio',asset_id:asset.id,start_seconds:0,duration_seconds:buffer.duration,offset_seconds:0,gain_db:0,fade_in_seconds:0,fade_out_seconds:0,reverse:false,pitch_semitones:0,time_stretch:1});
    await saveSession({...session, title:'Saved embedded take',assets:[asset],tracks:[track]});
    const reopened = await loadSession(session.id);
    assert(reopened.title==='Saved embedded take'&&reopened.assets[0]?.id===asset.id,'Saved manifest must reopen');
    assert(reopened.tracks[0]?.kind==='audio'&&reopened.tracks[0].clips[0]?.asset_id===asset.id,'Reopened clip must point to uploaded recording');
    result.textContent = JSON.stringify({ok:true,sessionId:session.id,assetId:asset.id,bytes:blob.size,duration:buffer.duration,rms});
  } catch (e) {
    result.textContent = JSON.stringify({ok:false,error:String(e instanceof Error?e.message:e)});
  } finally {
    recorder?.dispose();
    if(source && source.state!=='closed') await source.close().catch(()=>{});
  }
};
