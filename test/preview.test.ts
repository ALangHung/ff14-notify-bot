import { describe, expect, it } from 'vitest';
import { cyclePanel, levePanel, markHandled } from '../src/discord/panels';
import { DEFAULT_CONFIGS } from '../src/domain/cycles';
import { formatTimestamp, relativeTime, renderMessage, renderMarkdown } from '../scripts/discord-preview/render';

describe('示意圖的時間戳記格式（和實際 Discord 畫面比對）', () => {
  // 截圖：房屋抽籤申請期截止 <t:1796310000:f> 在日本時間顯示「十二月 04, 2026 上午 12:00」
  it('f：月份 日, 年 上午／下午 時:分', () => {
    expect(formatTimestamp(1796310000, 'f', 'Asia/Tokyo', 0)).toBe('十二月 04, 2026 上午 12:00');
    expect(formatTimestamp(1796299200, 'f', 'Asia/Tokyo', 0)).toBe('十二月 03, 2026 下午 09:00');
    expect(formatTimestamp(1796299200, 'f', 'Asia/Taipei', 0)).toBe('十二月 03, 2026 下午 08:00');
  });

  it('t：訊息標頭的時間', () => {
    expect(formatTimestamp(Date.UTC(2026, 11, 3, 6, 48) / 1000, 't', 'Asia/Tokyo', 0)).toBe('下午 03:48');
    expect(formatTimestamp(Date.UTC(2026, 11, 3, 3, 0) / 1000, 't', 'Asia/Tokyo', 0)).toBe('下午 12:00');
  });

  it('R：相對時間', () => {
    const t = 1796310000;
    expect(relativeTime(t, t - 8 * 3600)).toBe('8 小時後');
    expect(relativeTime(t, t - 5 * 3600)).toBe('5 小時後');
    expect(relativeTime(t, t - 3 * 86400)).toBe('3 天後');
    expect(relativeTime(t, t + 30)).toBe('幾秒前');
    expect(relativeTime(t, t + 20 * 60)).toBe('20 分鐘前');
  });
});

describe('Markdown 與面板', () => {
  it('標題、粗體、時間戳記，並跳脫 HTML', () => {
    const html = renderMarkdown('### 標題\n**粗** <b>x</b> <t:1796310000:R>', 'Asia/Tokyo', 1796310000 - 3600);
    expect(html).toContain('<div class="h3">標題</div>');
    expect(html).toContain('<strong>粗</strong>');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('>1 小時後</span>');
  });

  it('按鈕畫在面板（Container）裡面；按下後按鈕停用', () => {
    const body = levePanel('threshold', 82, 80, 'u', 1796280000);
    const html = renderMessage({ caption: 'c', body, at: 1796280000 }, { title: 't', botName: 'bot', timeZone: 'Asia/Taipei' });
    const container = html.indexOf('class="container"');
    expect(container).toBeGreaterThan(-1);
    expect(html.indexOf('class="row"')).toBeGreaterThan(container);
    expect(html).toContain('已清除</span>');

    const done = markHandled(body.components, '已清除');
    const html2 = renderMessage({ caption: 'c', body: { ...body, components: done }, at: 1796280000 }, { title: 't', botName: 'bot', timeZone: 'Asia/Taipei' });
    expect(html2).toContain('btn primary disabled');
  });

  it('所有週期面板都能畫出來', () => {
    for (const ev of ['verminion', 'lottery'] as const) {
      const cfg = { ...DEFAULT_CONFIGS[ev], anchor: 1796000000 };
      for (const s of cfg.stages) {
        const html = renderMessage(
          { caption: s.id, body: cyclePanel(cfg, s.id, 0, 'u'), at: 1796000000 },
          { title: 't', botName: 'bot', timeZone: 'Asia/Taipei' },
        );
        expect(html).toContain('class="container"');
        expect(html).not.toContain('&lt;t:');
      }
    }
  });
});
