import React, { Fragment, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

const roots = new WeakMap();
const regions = new WeakMap();
let revision = 0;

// Reader extraction, archive lookup and edition updates complete independently.
export function Region({ as: Tag = 'div', children, ...props }) {
  const [content, setContent] = useState(children);
  return (
    <Tag
      {...props}
      ref={(node) => {
        if (!node) return;
        regions.set(node, setContent);
        return () => {
          regions.delete(node);
        };
      }}
    >
      {content}
    </Tag>
  );
}

export function paint(container, content) {
  const setContent = regions.get(container);
  if (setContent) {
    flushSync(() => setContent(content));
    return;
  }
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
  }
  // History restoration and paragraph tracking measure the committed route.
  flushSync(() => root.render(<Fragment key={++revision}>{content}</Fragment>));
}
