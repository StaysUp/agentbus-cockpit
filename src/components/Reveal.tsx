import React from 'react';
import { pieces } from '../data/reveal';

// A command line with each hidden character drawn as its code point, marked
// apart from the text around it (data/reveal.ts).
export const Reveal: React.FC<{ text: string }> = ({ text }) => (
  <>
    {pieces(text).map((p, i) =>
      'hidden' in p ? (
        <span key={i} className="hidden-char" title={`Hidden character ${p.hidden}`}>
          {p.hidden}
        </span>
      ) : (
        <React.Fragment key={i}>{p.text}</React.Fragment>
      )
    )}
  </>
);
