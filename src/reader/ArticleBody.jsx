import React from 'react';
import { parseDocument } from 'htmlparser2';
import { httpURL, offline, pilot } from './model.js';

const tags = new Set('p div br strong em b i ul ol li blockquote h2 h3 h4 pre code a figure figcaption hr table thead tbody tr td th sup sub dl dt dd span img small'.split(' '));

function articleLink(value) {
  const guide = offline?.guide || '/pilot-dart-field-guide.pdf';
  if (pilot && value?.split('#')[0] === guide) return value;
  return httpURL(value)?.href;
}

function renderNodes(nodes, depth) {
  if (depth > 100) return null;
  return nodes.map((node, key) => {
    if (node.type === 'text') return node.data;
    if (node.type !== 'tag' || !tags.has(node.name)) return null;
    const { name, attribs, children } = node;
    if (name === 'img') {
      const src = httpURL(attribs.src)?.href;
      return src ? <img key={key} src={src} alt={attribs.alt || ''} loading="lazy" referrerPolicy="no-referrer" /> : null;
    }
    if (name === 'br' || name === 'hr') return React.createElement(name, { key });
    const content = renderNodes(children, depth + 1);
    if (name === 'a') {
      const href = articleLink(attribs.href);
      return <a key={key} href={href} target={href ? '_blank' : undefined} rel="noopener noreferrer">{content}</a>;
    }
    return React.createElement(name, { key }, content);
  });
}

export function ArticleBody({ html }) {
  const document = parseDocument(typeof html === 'string' ? html : '');
  return <div className="article-body">{renderNodes(document.children, 0)}</div>;
}
