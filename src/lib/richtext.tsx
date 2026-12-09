import { documentToReactComponents } from '@contentful/rich-text-react-renderer'
import { BLOCKS, MARKS, INLINES } from '@contentful/rich-text-types'
import type { Document, Block, Inline } from '@contentful/rich-text-types'
import React from 'react'
import { Link } from 'react-router-dom'
import CodeBlock from '../components/CodeBlock'

interface TextNode {
  nodeType: 'text'
  value: string
  marks?: Array<{ type: string }>
}

interface ContentNode {
  nodeType: string
  content?: TextNode[]
  data?: Record<string, unknown>
}

function isCodeParagraph(node: ContentNode): boolean {
  if (node.nodeType !== 'paragraph' || !node.content) return false
  return node.content.every(
    (child) => child.nodeType === 'text' && child.marks?.some((m) => m.type === 'code')
  )
}

function isEmptyParagraph(node: ContentNode): boolean {
  if (node.nodeType !== 'paragraph' || !node.content) return false
  return node.content.every((child) => child.nodeType === 'text' && child.value.trim() === '')
}

function getCodeText(node: ContentNode): string {
  return node.content?.map((c) => c.value).join('') || ''
}

const isCodeText = (n: TextNode) => n.nodeType === 'text' && !!n.marks?.some((m) => m.type === 'code')

// Contentful often stores a code block and the prose that follows it (or precedes it) in a
// single paragraph: a code-marked run with newlines, then plain text. Rendered as is, the
// code collapses inline into the sentence. Split such paragraphs so each multi-line or
// line-on-its-own code run becomes its own code paragraph, and the prose around it stays prose.
function splitMixedParagraph(node: ContentNode): ContentNode[] {
  if (node.nodeType !== 'paragraph' || !node.content || node.content.every(isCodeText)) return [node]

  // Join adjacent code runs (e.g. code + bold+code) so a block isn't cut in pieces
  const runs: TextNode[] = []
  for (const child of node.content) {
    const last = runs[runs.length - 1]
    if (last && isCodeText(last) && isCodeText(child)) {
      runs[runs.length - 1] = { ...last, value: last.value + child.value }
    } else {
      runs.push(child)
    }
  }

  const isBlockCode = (i: number): boolean => {
    const run = runs[i]
    if (!isCodeText(run)) return false
    const trimmed = run.value.trim()
    if (!trimmed) return false
    if (trimmed.includes('\n')) return true
    // A one-line snippet that sits on its own line
    const prev = runs[i - 1]
    const next = runs[i + 1]
    const startsLine = !prev || run.value.startsWith('\n') || (prev.nodeType === 'text' && prev.value.endsWith('\n'))
    const endsLine = !next || run.value.endsWith('\n') || (next.nodeType === 'text' && next.value.startsWith('\n'))
    return startsLine && endsLine
  }

  if (!runs.some((_, i) => isBlockCode(i))) return [node]

  const out: ContentNode[] = []
  let prose: TextNode[] = []
  const flushProse = () => {
    // Trim the line breaks that separated the prose from the code
    const trimmed = prose.map((c, idx) => {
      if (c.nodeType !== 'text') return c
      let value = c.value
      if (idx === 0) value = value.replace(/^\s+/, '')
      if (idx === prose.length - 1) value = value.replace(/\s+$/, '')
      return { ...c, value }
    })
    if (trimmed.some((c) => c.nodeType !== 'text' || c.value !== '')) {
      out.push({ ...node, content: trimmed })
    }
    prose = []
  }
  runs.forEach((run, i) => {
    if (isBlockCode(i)) {
      flushProse()
      out.push({
        nodeType: 'paragraph',
        content: [{ ...run, value: run.value.replace(/^\n+|\s+$/g, '') }],
        data: {},
      })
    } else {
      prose.push(run)
    }
  })
  flushProse()
  return out
}

function mergeCodeBlocks(doc: Document): Document {
  const merged: ContentNode[] = []
  const nodes = (doc.content as ContentNode[]).flatMap(splitMixedParagraph)
  let i = 0
  while (i < nodes.length) {
    if (isCodeParagraph(nodes[i])) {
      const lines: string[] = [getCodeText(nodes[i])]
      let j = i + 1
      while (j < nodes.length) {
        if (isCodeParagraph(nodes[j])) {
          lines.push(getCodeText(nodes[j]))
          j++
        } else if (isEmptyParagraph(nodes[j]) && j + 1 < nodes.length && isCodeParagraph(nodes[j + 1])) {
          lines.push('')
          j++
        } else {
          break
        }
      }
      merged.push({
        nodeType: 'paragraph',
        content: [{ nodeType: 'text', value: lines.join('\n'), marks: [{ type: 'code' }] }],
        data: {},
      })
      i = j
    } else {
      merged.push(nodes[i])
      i++
    }
  }
  return { ...doc, content: merged } as Document
}

type ParagraphNode = { content?: TextNode[] }

const options = {
  renderMark: {
    [MARKS.BOLD]: (text: React.ReactNode) => <strong>{text}</strong>,
    [MARKS.ITALIC]: (text: React.ReactNode) => <em>{text}</em>,
    [MARKS.UNDERLINE]: (text: React.ReactNode) => <u>{text}</u>,
    [MARKS.CODE]: (text: React.ReactNode) => <code>{text}</code>,
    [MARKS.STRIKETHROUGH]: (text: React.ReactNode) => <del>{text}</del>,
    [MARKS.SUPERSCRIPT]: (text: React.ReactNode) => <sup>{text}</sup>,
    [MARKS.SUBSCRIPT]: (text: React.ReactNode) => <sub>{text}</sub>,
  },
  renderNode: {
    [BLOCKS.PARAGRAPH]: (node: Block | Inline, children: React.ReactNode) => {
      const p = node as ParagraphNode
      const isCodeBlock = p.content?.every(
        (c) => c.nodeType === 'text' && c.marks?.some((m) => m.type === 'code')
      )
      if (isCodeBlock) {
        const code = p.content?.map((c) => c.value).join('') || ''
        return <CodeBlock code={code} />
      }
      return <p>{children}</p>
    },
    [BLOCKS.HEADING_1]: (_: Block | Inline, children: React.ReactNode) => <h1>{children}</h1>,
    [BLOCKS.HEADING_2]: (_: Block | Inline, children: React.ReactNode) => <h2>{children}</h2>,
    [BLOCKS.HEADING_3]: (_: Block | Inline, children: React.ReactNode) => <h3>{children}</h3>,
    [BLOCKS.HEADING_4]: (_: Block | Inline, children: React.ReactNode) => <h4>{children}</h4>,
    [BLOCKS.HEADING_5]: (_: Block | Inline, children: React.ReactNode) => <h5>{children}</h5>,
    [BLOCKS.HEADING_6]: (_: Block | Inline, children: React.ReactNode) => <h6>{children}</h6>,
    [BLOCKS.UL_LIST]: (_: Block | Inline, children: React.ReactNode) => <ul>{children}</ul>,
    [BLOCKS.OL_LIST]: (_: Block | Inline, children: React.ReactNode) => <ol>{children}</ol>,
    [BLOCKS.LIST_ITEM]: (_: Block | Inline, children: React.ReactNode) => <li>{children}</li>,
    [BLOCKS.QUOTE]: (_: Block | Inline, children: React.ReactNode) => (
      <blockquote>{children}</blockquote>
    ),
    [BLOCKS.HR]: () => <hr className="article-hr" />,
    [BLOCKS.TABLE]: (_: Block | Inline, children: React.ReactNode) => (
      <div className="article-table-wrap">
        <table>
          <tbody>{children}</tbody>
        </table>
      </div>
    ),
    [BLOCKS.TABLE_ROW]: (_: Block | Inline, children: React.ReactNode) => <tr>{children}</tr>,
    [BLOCKS.TABLE_CELL]: (_: Block | Inline, children: React.ReactNode) => <td>{children}</td>,
    [BLOCKS.TABLE_HEADER_CELL]: (_: Block | Inline, children: React.ReactNode) => (
      <th>{children}</th>
    ),
    [INLINES.HYPERLINK]: (node: Block | Inline, children: React.ReactNode) => (
      <a
        href={(node as { data?: { uri?: string } }).data?.uri}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    ),
    [INLINES.ENTRY_HYPERLINK]: (node: Block | Inline, children: React.ReactNode) => {
      const target = (node as { data?: { target?: { sys?: { id?: string }; fields?: { id?: unknown } } } }).data?.target
      const id = target?.fields?.id != null ? String(target.fields.id) : target?.sys?.id
      return <Link to={`/essays/${id}`}>{children}</Link>
    },
    [INLINES.ASSET_HYPERLINK]: (node: Block | Inline, children: React.ReactNode) => (
      <a
        href={(node as { data?: { target?: { fields?: { file?: { url?: string } } } } }).data?.target?.fields?.file?.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    ),
    [BLOCKS.EMBEDDED_ASSET]: (node: Block | Inline) => {
      const { title, description, file } = (
        node as { data?: { target?: { fields?: { title?: string; description?: string; file?: { url?: string } } } } }
      ).data?.target?.fields || {}
      const rawUrl = file?.url || ''
      const src = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl
      return (
        <figure>
          <img src={src} alt={description || title || ''} loading="lazy" decoding="async" width="800" height="533" />
          {title && <figcaption>{title}</figcaption>}
        </figure>
      )
    },
    [BLOCKS.EMBEDDED_ENTRY]: (node: Block | Inline) => {
      const entryType = (
        node as { data?: { target?: { sys?: { contentType?: { sys?: { id?: string } } } } } }
      ).data?.target?.sys?.contentType?.sys?.id
      const entryTitle = (
        node as { data?: { target?: { fields?: { title?: string } } } }
      ).data?.target?.fields?.title
      return (
        <div className="article-embedded-entry">
          <p>{entryType}: {entryTitle || 'Untitled'}</p>
        </div>
      )
    },
  },
}

export default function RichTextRenderer({ content }: { content: Document | null }) {
  if (!content) return <p style={{ color: 'var(--color-text-3)', fontStyle: 'italic' }}>No content available.</p>
  const processed = mergeCodeBlocks(content)
  return <>{documentToReactComponents(processed, options)}</>
}
