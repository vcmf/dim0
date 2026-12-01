import { AnswerCardView } from "./answer-card-view"
import { useEffect, useMemo, useState } from "react"
import { useChat } from "@/features/agent/hooks/chat-context"
import type { ChatMessage } from "@/features/agent/types/chat"
import { useChatMessages, useChatStreaming } from "@/features/agent/hooks/use-chat-messages"
import { ResponseActions } from "@/features/agent/components/chat/actions/response-actions"


export interface AnswerCardProps {
  onOpenFullSheet: () => void
}


/**
 * Right-floating reader for the current turn's text answer. Pulses a soft ring
 * when a new answer arrives and hides while a turn is streaming. Dismissal is
 * per-message: closing the card keeps it closed until the next completion.
 */
export const AnswerCard = ({ onOpenFullSheet }: AnswerCardProps) => {
  const { chatId, local } = useChat()
  const isStreaming = useChatStreaming()
  const messages = useChatMessages()

  const [dismissedMessageId, setDismissedMessageId] = useState<string | null>(null)

  useEffect(() => {
    setDismissedMessageId(null)
  }, [chatId])

  const { assistantMessage, precedingUserPrompt } = useMemo(() => {
    if (!messages?.length) return { assistantMessage: null, precedingUserPrompt: null }
    const inChat = (m: ChatMessage): boolean => local || m.chatUid === chatId
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]
      if (!inChat(m)) continue
      if (m.role === "assistant" && !m.streaming) {
        const userMsg = [...messages.slice(0, i)].reverse().find((x) => x.role === "user" && inChat(x))
        return {
          assistantMessage: m,
          precedingUserPrompt: userMsg?.content?.markdown ?? null,
        }
      }
    }
    return { assistantMessage: null, precedingUserPrompt: null }
  }, [messages, chatId, local])

  if (isStreaming) return null
  if (!assistantMessage) return null
  if (dismissedMessageId === assistantMessage.id) return null

  const text = assistantMessage.content?.markdown?.trim() ?? ""
  if (!text) return null

  return <AnswerCardView key={assistantMessage.id}
    messageId={assistantMessage.id} text={text} precedingUserPrompt={precedingUserPrompt}
    onOpenFullSheet={onOpenFullSheet} onDismiss={() => setDismissedMessageId(assistantMessage.id)}
    actions={<ResponseActions message={text} layout="vertical-compact" />}
  />
}
