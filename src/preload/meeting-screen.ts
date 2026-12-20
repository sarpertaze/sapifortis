import { contextBridge, ipcRenderer } from 'electron';

// SDP stays between the isolated preload and browser-owned source. Only the
// selected stream is handed to the meeting, never IPC or source IDs.
type VideoPipeline = {
  MediaStreamTrackProcessor: new (options:{track:MediaStreamTrack}) => {readable:ReadableStream<VideoFrame>};
  MediaStreamTrackGenerator: new (options:{kind:'video'}) => MediaStreamTrack & {writable:WritableStream<VideoFrame>};
};

export function installMeetingScreen() {
  if (!process.isMainFrame || location.origin !== 'https://meet.google.com') return;
  const channel = 'sapifortis:meeting-screen';
  const nonce = crypto.randomUUID();
  window.addEventListener(nonce + '-devices', () => {
    void ipcRenderer.invoke(channel + '-devices').catch(()=>{}).finally(() =>
      window.dispatchEvent(new Event(nonce + '-checked')));
  });
  let busy = false;
  window.addEventListener(nonce, async request => {
    const fail = () => window.dispatchEvent(new Event(nonce + '-denied'));
    if (busy || !navigator.userActivation.isActive) return fail();
    busy = true;
    const peer = new RTCPeerConnection({ iceServers: [] });
    const audioMode = (request as CustomEvent).detail;
    const audio = audioMode==='tab' || audioMode==='all';
    const stream = new MediaStream();
    let surface = '';
    let interval: number | undefined;
    let delivered = false;
    let closed = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      clearInterval(interval);
      clearTimeout(timeout);
      window.removeEventListener('pagehide', stop);
      ipcRenderer.removeListener(channel, stop);
      ipcRenderer.send(channel);
      peer.close();
      for (const track of stream.getTracks()) {
        if (track.readyState === 'ended') continue;
        track.stop();
        track.dispatchEvent(new Event('ended'));
      }
      busy = false;
      if (!delivered) fail();
    };
    let timeout = window.setTimeout(stop, 90000);
    window.addEventListener('pagehide', stop);
    ipcRenderer.on(channel, stop);
    peer.onconnectionstatechange = () => {
      if (['failed','disconnected'].includes(peer.connectionState)) stop();
    };
    peer.ontrack = event => {
      event.track.onended = stop;
      if (event.track.kind !== 'video') {
        stream.addTrack(event.track);
        return;
      }
      // Keep decoded frames in Chromium's video pipeline. Presenting a local
      // source allows the conference to clone, constrain and send it normally.
      const api = window as unknown as VideoPipeline;
      const input = new api.MediaStreamTrackProcessor({track:event.track});
      const track = new api.MediaStreamTrackGenerator({kind:'video'});
      stream.addTrack(track);
      void input.readable.pipeTo(track.writable).then(stop,stop);
      // A receiver may unmute before it has decoded a frame. Publishing then
      // leaves getSettings() without dimensions and constraint negotiation fails.
      const video = document.createElement('video');
      video.dataset.surface = surface;
      video.hidden = true;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      void video.play().then(() => {
        if (closed || delivered) return;
        if (!video.videoWidth || !video.videoHeight || !track.getSettings().width) return stop();
        clearTimeout(timeout);
        track.contentHint = 'detail';
        document.documentElement.appendChild(video);
        // If the page no longer has a receiver, dispose of the capture now.
        delivered = !video.dispatchEvent(new Event(nonce + '-ready', { bubbles: true, cancelable:true }));
        video.remove();
        video.srcObject = null;
        if (!delivered) return stop();
        interval = window.setInterval(() => { if (track.readyState === 'ended') stop(); }, 300);
      }).catch(stop);
    };
    try {
      peer.addTransceiver('video', {direction:'recvonly'});
      if (audio) peer.addTransceiver('audio', {direction:'recvonly'});
      await peer.setLocalDescription(await peer.createOffer());
      if (peer.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
        peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); };
      });
      if (closed) return;
      const result = await ipcRenderer.invoke(channel, peer.localDescription?.sdp, audioMode);
      if (!result?.answer || closed) return stop();
      clearTimeout(timeout);
      timeout = window.setTimeout(stop, 12000);
      surface = result.surface;
      await peer.setRemoteDescription({type:'answer', sdp:result.answer});
    } catch { stop(); }
  });
  contextBridge.executeInMainWorld({args:[nonce], func: (key: string) => {
    const devices = navigator.mediaDevices;
    if (!devices) return;
    const query = navigator.permissions.query.bind(navigator.permissions);
    let checking: Promise<void> | undefined;
    navigator.permissions.query = async descriptor => {
      if (['microphone','camera','speaker-selection'].includes(descriptor?.name) &&
          /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(location.pathname)) {
        checking ??= new Promise<void>(resolve => {
          window.addEventListener(key + '-checked',()=>resolve(),{once:true});
          window.dispatchEvent(new Event(key + '-devices'));
        });
        await checking;
      }
      return query(descriptor);
    };
    let pending = false;
    Object.defineProperty(Object.getPrototypeOf(devices), 'getDisplayMedia', { configurable: true, writable: true,
      value: async (options?: DisplayMediaStreamOptions & { systemAudio?: 'include' | 'exclude' }) => {
        if (options?.video === false) throw new TypeError('Video required');
        if (pending || !navigator.userActivation.isActive)
          throw new DOMException('Select Share in the meeting.', 'InvalidStateError');
        pending = true;
        return new Promise<MediaStream>((resolve,reject) => {
          const clean = () => {
            pending = false;
            window.removeEventListener(key + '-ready', ready);
            window.removeEventListener(key + '-denied', denied);
          };
          const denied = () => { clean(); reject(new DOMException('Screen sharing cancelled', 'NotAllowedError')); };
          const ready = (event: Event) => {
            const stream = (event.target as HTMLVideoElement)?.srcObject;
            if (!(stream instanceof MediaStream)) return denied();
            const surface = (event.target as HTMLVideoElement).dataset.surface;
            const track = stream.getVideoTracks()[0];
            if (track && surface) {
              const decorate = (video: MediaStreamTrack, parent?: MediaStreamTrack): MediaStreamTrack => {
                const settings = video.getSettings.bind(video);

                video.getSettings = () => {
                  const own = settings();
                  const base = !own.width && parent ? parent.getSettings() : undefined;
                  return {...base, ...own, displaySurface:surface};
                };
                // A native clone shares the receiver's fixed format and can
                // reject even ideal width constraints. Give each outgoing copy
                // its own local video source without a canvas or extra encoder.
                video.clone = () => {
                  const api = window as unknown as VideoPipeline;
                  const source = new api.MediaStreamTrackProcessor({track:video});
                  const copy = new api.MediaStreamTrackGenerator({kind:'video'});
                  copy.enabled = video.enabled;
                  copy.contentHint = video.contentHint;
                  void source.readable.pipeTo(copy.writable).catch(()=>copy.stop());
                  return decorate(copy,video);
                };
                if (parent) {
                  // New receivers also need a decoded frame before applyConstraints.
                  const apply = video.applyConstraints.bind(video);
                  video.applyConstraints = async constraints => {
                    if (!settings().width && video.readyState === 'live') {
                      const preview = document.createElement('video');
                      preview.muted = true;
                      preview.playsInline = true;
                      preview.srcObject = new MediaStream([video]);
                      let timer: number | undefined;
                      try {
                        await Promise.race([preview.play(), new Promise<void>(done=>{
                          timer = window.setTimeout(done, 2000);
                        })]);
                      } finally {
                        clearTimeout(timer);
                        preview.srcObject = null;
                      }
                    }
                    return apply(constraints);
                  };
                }
                return video;
              };
              decorate(track);
              const supportStreamClone = (input:MediaStream):MediaStream => {
                input.clone = () => supportStreamClone(new MediaStream(input.getTracks().map(t=>t.clone())));
                return input;
              };
              supportStreamClone(stream);
            } else return denied();
            event.preventDefault();
            clean();
            resolve(stream);
          };
          window.addEventListener(key + '-ready', ready);
          window.addEventListener(key + '-denied', denied);
          window.dispatchEvent(new CustomEvent(key,{detail: !options?.audio ? 'none' : options.systemAudio === 'exclude' ? 'tab' : 'all'}));
        });
      },
    });
  }});
}
