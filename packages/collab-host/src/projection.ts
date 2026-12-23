/** MCP projection for native DSH tool results, including attachment-backed images. @module */
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { CallToolResult } from '@modelcontextprotocol/server'

function text(value: string): CallToolResult['content'][number] {
  return { type: 'text', text: value }
}

/**
 * Translate native text and image references into MCP content blocks.
 * @param result - Settled native execution result.
 * @param deferred - Additional context emitted by the same tool batch.
 * @param attachments - B-side image reader for session references.
 * @param signal - Connection and request lifetime.
 * @returns Rendered MCP content and the native error flag.
 */
export async function projectToolResult(
  result: ToolExecutionResult,
  deferred: readonly UserMessage[],
  attachments: Pick<AttachmentStore, 'readImage'>,
  signal: AbortSignal,
): Promise<CallToolResult> {
  const content: CallToolResult['content'] = []
  const failure = result.isError ? result.error.message : undefined
  const blocks: ContentBlock[] = [...result.content, ...deferred.flatMap(message => message.content)]
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        content.push(text(failure !== undefined && block.text === `Error: ${failure}` ? failure : block.text))
        break
      case 'image': {
        const image = await attachments.readImage(block.attachment, signal)
        content.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.ref.mediaType })
        break
      }
      default:
        content.push(text(`[${block.type} content omitted]`))
    }
  }
  return result.isError ? { content, isError: true } : { content }
}
