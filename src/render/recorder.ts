/** What the score strip above the board shows in a recorded video. */
export interface HudState {
  /** `share` is the fraction of the board's capacity the team holds. */
  teams: Array<{ name: string; color: string; wins: number; share: number }>;
  round: number;
  /** Leading team index, or -1 when level. */
  leadTeam: number;
  /** 0..1 — how far the lead is toward the lead needed to win. */
  leadShare: number;
  /** Winning team index, or -1 while the battle is undecided. */
  winner: number;
}

const HUD_HEIGHT = 56;
const MIME_TYPES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'];

/**
 * Records the board plus a score strip to a video file. The board canvas is
 * copied onto a separate canvas each frame, so the live view stays clean.
 */
export class VideoRecorder {
  private readonly out = document.createElement('canvas');
  private readonly ctx = this.out.getContext('2d')!;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];

  get active(): boolean {
    return this.recorder !== null;
  }

  static get supported(): boolean {
    return typeof MediaRecorder !== 'undefined' && MIME_TYPES.some((m) => MediaRecorder.isTypeSupported(m));
  }

  start(board: HTMLCanvasElement): void {
    if (this.recorder) return;
    // Even dimensions keep video encoders happy.
    this.out.width = board.width + (board.width % 2);
    const height = board.height + HUD_HEIGHT * this.scale(board);
    this.out.height = height + (height % 2);
    const mimeType = MIME_TYPES.find((m) => MediaRecorder.isTypeSupported(m));
    this.chunks = [];
    this.recorder = new MediaRecorder(this.out.captureStream(60), { mimeType, videoBitsPerSecond: 8_000_000 });
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start(1000);
  }

  /** Stop and return the finished video. */
  stop(): Promise<Blob> {
    const recorder = this.recorder;
    if (!recorder) return Promise.resolve(new Blob());
    this.recorder = null;
    return new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(this.chunks, { type: recorder.mimeType }));
      recorder.stop();
    });
  }

  /** Device pixels per CSS pixel on the board canvas. */
  private scale(board: HTMLCanvasElement): number {
    return Math.max(1, Math.round(board.width / Math.max(1, board.clientWidth)));
  }

  /** Compose one video frame. Call every animation frame while recording. */
  frame(board: HTMLCanvasElement, hud: HudState): void {
    if (!this.recorder) return;
    const { ctx, out } = this;
    const s = this.scale(board);
    const hudH = HUD_HEIGHT * s;
    const w = out.width;

    ctx.fillStyle = '#15151a';
    ctx.fillRect(0, 0, w, out.height);
    ctx.drawImage(board, 0, hudH);

    ctx.textBaseline = 'middle';
    const barY = 40 * s;
    const barH = 6 * s;
    const barX = 12 * s;
    const barW = w - 24 * s;
    ctx.fillStyle = '#2a2a31';
    ctx.fillRect(barX, barY, barW, barH);

    if (hud.teams.length === 2) {
      ctx.font = `600 ${18 * s}px ui-sans-serif, system-ui, sans-serif`;
      const [a, b] = hud.teams;
      ctx.textAlign = 'left';
      ctx.fillStyle = a.color;
      ctx.fillText(`${a.name}  ${a.wins}`, 12 * s, 20 * s);
      ctx.textAlign = 'right';
      ctx.fillStyle = b.color;
      ctx.fillText(`${b.wins}  ${b.name}`, w - 12 * s, 20 * s);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b4b4c0';
      ctx.font = `${13 * s}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`round ${hud.round}`, w / 2, 20 * s);

      // Tug-of-war bar: fills from the centre toward the leader's side.
      if (hud.leadTeam >= 0) {
        const len = (barW / 2) * Math.min(1, hud.leadShare);
        ctx.fillStyle = hud.teams[hud.leadTeam].color;
        ctx.fillRect(hud.leadTeam === 0 ? w / 2 - len : w / 2, barY, len, barH);
      }
      ctx.fillStyle = '#9a9aa8';
      ctx.fillRect(w / 2, barY - 3 * s, s, barH + 6 * s);
    } else {
      // Three or more teams: names in columns, round at the right, and a bar
      // showing each team's share of the board.
      const roundW = 90 * s;
      const colW = (w - roundW - 12 * s) / hud.teams.length;
      ctx.font = `600 ${16 * s}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'left';
      hud.teams.forEach((team, i) => {
        ctx.fillStyle = team.color;
        ctx.fillText(`${team.name}  ${team.wins}`, 12 * s + colW * i, 20 * s);
      });
      ctx.textAlign = 'right';
      ctx.fillStyle = '#b4b4c0';
      ctx.font = `${13 * s}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`round ${hud.round}`, w - 12 * s, 20 * s);
      let x = barX;
      for (const team of hud.teams) {
        const len = barW * Math.max(0, Math.min(1, team.share));
        ctx.fillStyle = team.color;
        ctx.fillRect(x, barY, len, barH);
        x += len;
      }
    }
    ctx.textAlign = 'center';

    if (hud.winner >= 0) {
      const team = hud.teams[hud.winner];
      const text = `${team.name} wins!`;
      ctx.font = `700 ${30 * s}px ui-sans-serif, system-ui, sans-serif`;
      const boxW = ctx.measureText(text).width + 56 * s;
      const boxH = 64 * s;
      const boxX = (w - boxW) / 2;
      const boxY = hudH + 28 * s;
      ctx.fillStyle = 'rgba(21,21,26,0.88)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = team.color;
      ctx.lineWidth = 2 * s;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = team.color;
      ctx.fillText(text, w / 2, boxY + boxH / 2);
    }
  }
}
