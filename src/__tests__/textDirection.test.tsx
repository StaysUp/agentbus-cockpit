// @vitest-environment jsdom
// Text a person wrote takes its direction from itself wherever it is shown or
// typed, so a name in Arabic that holds English words keeps its words in order.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LongText } from '../components/InfoPanel';
import { ConvoColumn } from '../components/ConvoColumn';
import { Row, Rows } from '../components/Row';
import { TitleEdit } from '../components/TitleEdit';
import { UnsentCards } from '../components/UnsentCards';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { ev, jsonl, openSession, render, unmountAll } from './helpers';

const TITLE = 'أصلح خطأ API في config.py!';
const dirOf = (el: Element | null | undefined) => el!.getAttribute('dir');

async function session() {
  const src = new ReplayDataSource(
    jsonl([
      ev({ kind: 'turn.started', session: 'm1', turn: 'T1', exchange: 'x1', text: TITLE }),
      ev({ kind: 'model.requested', session: 'm1', turn: 'T1', exchange: 'x1', model: 'm' }),
      ev({ kind: 'model.responded', session: 'm1', turn: 'T1', exchange: 'x1', status: 200, text: 'Done.' }),
    ]),
  );
  return (await openSession(src, 'm1'))!;
}

describe('text takes its direction from itself', () => {
  afterEach(unmountAll);

  it("a row's name, as text and as a button", async () => {
    const r = await render(
      <Rows label="Sessions">
        <Row name={TITLE} />
        <Row name={TITLE} onSelect={() => {}} />
      </Rows>,
    );
    const names = [...r.container.querySelectorAll('.row-name')];
    expect(names.map((n) => n.tagName)).toEqual(['SPAN', 'BUTTON']);
    expect(names.map(dirOf)).toEqual(['auto', 'auto']);
  });

  it("the session's title in the header, and the box that renames it", async () => {
    const r = await render(<ConvoColumn session={await session()} selectedTurn={null} onSelectTurn={() => {}} />);
    expect(dirOf(r.container.querySelector('#c-head .colhead-title'))).toBe('auto');
    const edit = await render(<TitleEdit title={TITLE} onSave={async () => {}} onDone={() => {}} />);
    expect(dirOf(edit.container.querySelector('input'))).toBe('auto');
  });

  it('a message not sent, and the title it was for inside an English name', async () => {
    const r = await render(<UnsentCards list={[{ id: 'u1', title: TITLE, text: TITLE }]} />);
    expect(r.container.querySelector('.row-name')!.textContent).toBe(`For ${TITLE}`);
    expect(r.container.querySelector('.row-name bdi')!.textContent).toBe(TITLE);
    expect(dirOf(r.container.querySelector('.ctx-text'))).toBe('auto');
  });

  it("an agent's instructions", async () => {
    const r = await render(<LongText text={TITLE} />);
    expect(dirOf(r.container.querySelector('p'))).toBe('auto');
  });

  it('each line of long text finds its own direction', () => {
    const css = readFileSync('src/styles/app.css', 'utf8');
    expect(css).toMatch(/\.info-text \{ unicode-bidi: plaintext; \}/);
  });
});
