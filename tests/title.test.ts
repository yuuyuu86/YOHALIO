import { describe, it, expect } from 'vitest';
import { shortTitle } from '../src/shared/title';

describe('short titles for the task list', () => {
  it.each([
    ['招待: 事前チェック（4-6 425A） - 2026年 12月 16日 (水) 午後7:50～午後7:55 (JST)', false, '事前チェック', null],
    ['招待: 電力PJ - 2026年 12月 15日 (火) 午後3:30 ～ 午後4時 (JST)', false, '電力PJ', null],
    ['更新された招待: 1年生 Group Presentation Retake - 2027年 1月 12日 (火) 午後3:15', false, '1年生 Group Presentation Retake', null],
    ['Invitation: Weekly sync @ Wed Dec 16, 2026 7:50pm - 7:55pm (JST)', false, 'Weekly sync', null],
    ['後期第11回 「補点課題」提出場所(基礎数学I（1年生）)', true, '補点課題', '基礎数学I'],
    ['#21_油画鑑賞とドローイング導入(表現基礎（1年生）)', true, '#21_油画鑑賞とドローイング導入', '表現基礎'],
    ['1209リフレクションシート(起業家探究)', true, '1209リフレクションシート', '起業家探究'],
    ['現代社会A 第9回（12/11）リフレクションシート(現代社会A)', true, '現代社会A 第9回（12/11）リフレクションシート', '現代社会A'],
    ['発表用PCの接続テストをする', false, '発表用PCの接続テストをする', null],
    ['資料（案）を見直す', false, '資料（案）を見直す', null],   // one's own title is left as written
  ])('%s', (title, cr, text, tag) => expect(shortTitle(title, cr)).toEqual({ text, tag }));
});
