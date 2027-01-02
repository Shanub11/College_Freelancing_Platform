import { useState, useEffect, useRef, Fragment } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Id } from "../../convex/_generated/dataModel";
import { compressImage } from "@/lib/imageUtils";
import { toast } from "sonner";
import { sanitizeText } from "@/lib/sanitize";
import { scrollBehavior } from "@/lib/motion";
import { ArrowLeft, MessageSquare } from "lucide-react";
import Modal from "./Modal";

interface ChatInterfaceProps {
  isOpen: boolean;
  onClose: () => void;
  initialConversation?: {
    projectId?: Id<"projectRequests">;
    clientId: Id<"users">;
    freelancerId: Id<"users">;
  } | null;
  currentUserId: Id<"users">;
}

export function ChatInterface({ isOpen, onClose, initialConversation, currentUserId }: ChatInterfaceProps) {
  const { results: conversations, status, loadMore } = usePaginatedQuery(
    api.chat.getConversations,
    {},
    { initialNumItems: 20 }
  );
  const getOrCreate = useMutation(api.chat.getOrCreateConversation);
  const markAsRead = useMutation(api.chat.markAsRead);
  
  const [selectedConversationId, setSelectedConversationId] = useState<Id<"conversations"> | null>(null);
  
  // Handle initial conversation request (e.g. from "Chat" button)
  useEffect(() => {
    const setupInitial = async () => {
      if (initialConversation && isOpen) {
        try {
          const payload = initialConversation.projectId
            ? {
                clientId: initialConversation.clientId,
                freelancerId: initialConversation.freelancerId,
                projectId: initialConversation.projectId,
              }
            : {
                clientId: initialConversation.clientId,
                freelancerId: initialConversation.freelancerId,
              };
          const id = await getOrCreate(payload);
          setSelectedConversationId(id);
        } catch (err) {
          console.error("Failed to setup initial conversation:", err);
        }
      }
    };
    setupInitial();
  }, [initialConversation, isOpen]);

  // Mark as read when selecting a conversation
  useEffect(() => {
    if (selectedConversationId) {
      markAsRead({ conversationId: selectedConversationId });
    }
  }, [selectedConversationId]);

  if (!isOpen) return null;

  const selectedConversation = conversations.find(c => c._id === selectedConversationId);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Messages"
      showHeader={false}
      size="2xl"
      contentClassName="flex h-[85vh] flex-col overflow-hidden rounded-xl"
      bodyClassName="flex min-h-0 min-w-0 w-full flex-1"
    >
        {/* Sidebar */}
        <div className={`w-full flex-col border-r border-ink-200 bg-ink-50/70 dark:border-dark-border dark:bg-dark-surface-2/40 md:w-1/3 ${selectedConversationId ? "hidden md:flex" : "flex"}`}>
          <div className="flex items-center gap-2 border-b border-ink-200 bg-[var(--color-surface)] px-3 py-3 dark:border-dark-border">
            <button onClick={onClose} className="btn-icon btn-icon-sm" title="Close" aria-label="Close messages">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <h2 className="section-title">Messages</h2>
          </div>
          <div className="flex-1 overflow-y-auto">
            {!conversations || conversations.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <span className="empty-state-icon">
                  <MessageSquare className="h-5 w-5" strokeWidth={1.75} />
                </span>
                <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">No conversations yet.</p>
              </div>
            ) : (
              <>
                {conversations.map(c => (
                <div 
                  key={c._id}
                  onClick={() => setSelectedConversationId(c._id)}
                  className={`cursor-pointer border-b border-ink-200/70 p-3.5 transition-colors dark:border-dark-border/70 ${selectedConversationId === c._id ? 'bg-ink-100 dark:bg-dark-surface-2' : 'hover:bg-[var(--color-surface)] dark:hover:bg-dark-surface/60'}`}
                >
                  <div className="flex justify-between items-start mb-1">
                    <h3 className={`truncate pr-2 text-[0.8125rem] font-semibold ${c.unreadCount > 0 ? 'text-ink-900 dark:text-ink-50' : 'text-ink-700 dark:text-ink-200'}`}>
                      {c.otherUserName}
                    </h3>
                    {c.unreadCount > 0 && (
                      <span className="flex-shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold text-white">
                        {c.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between items-baseline gap-2">
                    <p className={`flex-1 truncate text-[0.75rem] ${c.unreadCount > 0 ? 'font-medium text-ink-700 dark:text-ink-200' : 'text-ink-500 dark:text-ink-400'}`}>
                      {c.lastMessage || "No messages yet"}
                    </p>
                    <p className="text-xs text-ink-500 dark:text-ink-400 flex-shrink-0">
                      {new Date(c.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                ))}
                {status === "CanLoadMore" && (
                  <button 
                    onClick={() => loadMore(20)}
                    className="btn-ghost btn-sm w-full"
                  >
                    Load More
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Chat Area */}
        <div className={`relative min-w-0 flex-1 flex-col bg-[var(--color-surface)] dark:bg-dark-bg ${selectedConversationId ? "flex" : "hidden md:flex"}`}>
          {selectedConversationId ? (
            <ChatWindow 
              conversationId={selectedConversationId} 
              currentUserId={currentUserId}
              recipientName={selectedConversation?.otherUserName || "User"}
              onClose={onClose}
              onBack={() => setSelectedConversationId(null)}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <span className="empty-state-icon h-12 w-12">
                <MessageSquare className="h-5 w-5" strokeWidth={1.5} />
              </span>
              <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Select a conversation to start chatting.</p>
            </div>
          )}
        </div>
    </Modal>
  );
}

function ChatWindow({ conversationId, currentUserId, recipientName, onClose, onBack }: { conversationId: Id<"conversations">, currentUserId: Id<"users">, recipientName: string, onClose: () => void, onBack?: () => void }) {
  const {
    results: rawMessages,
    status: messagesStatus,
    loadMore: loadMoreMessages,
  } = usePaginatedQuery(
    api.chat.getMessages,
    { conversationId },
    { initialNumItems: 50 }
  );
  const sendMessage = useMutation(api.chat.sendMessage);
  const generateUploadUrl = useMutation(api.chat.generateUploadUrl);
  const validateUpload = useMutation(api.storage.validateUpload);

  // Pages arrive newest first; display oldest to newest as before.
  const messages = [...rawMessages].sort(
    (a, b) => a.createdAt - b.createdAt || a._creationTime - b._creationTime
  );
  
  const [newMessage, setNewMessage] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const emojiPalette = [
    "😀", "😄", "😊", "🙂", "😉", "😍", "🤩", "😎",
    "👍", "👏", "🙏", "💪", "🔥", "✨", "🎉", "💯",
    "✅", "❌", "⚠️", "⏰", "📌", "📎", "💡", "🚀",
    "❤️", "💬", "📩", "🤝", "💰", "📈", "🧑‍💻", "🎯",
  ];
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastNewestIdRef = useRef<string | null>(null);
  const lastOldestIdRef = useRef<string | null>(null);
  const pendingScrollRef = useRef<{
    scrollHeight: number;
    scrollTop: number;
    oldestId: string | null;
  } | null>(null);
  // Set when a new message scrolls us to the bottom while an older page is
  // still loading, so that page does not pull the view back up.
  const stickToBottomRef = useRef(false);

  const handleSend = async (e: React.FormEvent | React.KeyboardEvent) => {
    e.preventDefault();
    if (!newMessage.trim() && !selectedFile) return;

    let attachmentId = undefined;
    if (selectedFile) {
      // Validate file size before attempting upload (max 5MB for chat attachments)
      const MAX_CHAT_FILE_SIZE = 5 * 1024 * 1024; // 5MB in bytes
      if (selectedFile.size > MAX_CHAT_FILE_SIZE) {
        toast.error(
          "File is too large. Maximum size for chat attachments is 5MB. " +
          "Please compress or resize the file and try again."
        );
        setSelectedFile(null);
        return;
      }
      setIsUploading(true);
      const compressedFile = await compressImage(selectedFile, 1200, 1200, 0.8);
      const postUrl = await generateUploadUrl();
      const result = await fetch(postUrl, {
        method: "POST",
        headers: { "Content-Type": compressedFile.type },
        body: compressedFile,
      });
      const { storageId } = await result.json();
      // SERVER-SIDE VALIDATION
      attachmentId = await validateUpload({
        storageId,
        category: "chat_attachment",
      });
    }

    await sendMessage({ conversationId, text: newMessage, attachment: attachmentId });
    setNewMessage("");
    setSelectedFile(null);
    setIsUploading(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  useEffect(() => {
    lastNewestIdRef.current = null;
    lastOldestIdRef.current = null;
    pendingScrollRef.current = null;
    stickToBottomRef.current = false;
  }, [conversationId]);

  // New messages scroll to the bottom. Loading older messages keeps the
  // current reading position instead of jumping down.
  useEffect(() => {
    const newest = rawMessages[0];
    const newestId = newest?._id ?? null;
    const oldest = rawMessages[rawMessages.length - 1];
    const oldestId = oldest?._id ?? null;
    const container = messagesContainerRef.current;
    const pending = pendingScrollRef.current;

    const hasNewMessage =
      lastNewestIdRef.current !== null &&
      newestId !== null &&
      newestId !== lastNewestIdRef.current;

    if (hasNewMessage) {
      if (pending && messagesStatus === "LoadingMore") {
        // The older page is still in flight; remember to stay at the bottom
        // when it lands instead of restoring the pre-load position.
        stickToBottomRef.current = true;
      } else {
        pendingScrollRef.current = null;
        stickToBottomRef.current = false;
      }
      messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior() });
      lastNewestIdRef.current = newestId;
      lastOldestIdRef.current = oldestId;
      return;
    }

    if (pending && container) {
      if (oldestId !== null && oldestId !== pending.oldestId) {
        // The older page actually arrived: keep the message the user was
        // reading in the same place (or stay at the bottom if a new message
        // took us there while the page was loading).
        pendingScrollRef.current = null;
        if (stickToBottomRef.current) {
          stickToBottomRef.current = false;
          messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior() });
        } else {
          container.scrollTop =
            container.scrollHeight - pending.scrollHeight + pending.scrollTop;
        }
        lastNewestIdRef.current = newestId;
        lastOldestIdRef.current = oldestId;
        return;
      }
      // Intermediate renders (status flips while the same messages are still
      // loaded) keep the saved position. Only drop it once loading has
      // settled without any older rows arriving.
      if (messagesStatus !== "LoadingMore" && oldestId === pending.oldestId) {
        pendingScrollRef.current = null;
      }
      lastNewestIdRef.current = newestId;
      return;
    }

    if (lastNewestIdRef.current === null) {
      messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior() });
    }
    lastNewestIdRef.current = newestId;
    lastOldestIdRef.current = oldestId;
  }, [rawMessages, messagesStatus]);

  const handleLoadOlder = () => {
    const container = messagesContainerRef.current;
    if (container) {
      pendingScrollRef.current = {
        scrollHeight: container.scrollHeight,
        scrollTop: container.scrollTop,
        oldestId: rawMessages[rawMessages.length - 1]?._id ?? null,
      };
      stickToBottomRef.current = false;
    }
    loadMoreMessages(50);
  };

  // Auto-resize height of textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [newMessage]);

  return (
    <div className="flex h-full w-full flex-col bg-[var(--color-surface)] dark:bg-dark-bg">
      {/* Header */}
      <div className="z-10 flex items-center justify-between gap-2 border-b border-ink-200 bg-[var(--color-surface)] px-3 py-2.5 dark:border-dark-border">
        <button onClick={onBack ?? onClose} aria-label="Back to conversations" className="btn-icon btn-icon-sm md:hidden">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
        </button>
        <div className="flex items-center gap-3 md:gap-4 min-w-0 flex-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-ink-100 text-[0.875rem] font-semibold text-ink-700 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-200">
            {recipientName?.[0] || "U"}
          </div>
          <div className="min-w-0">
            <h3 className="mb-0.5 truncate text-[0.875rem] font-semibold leading-tight text-ink-900 dark:text-ink-50">{recipientName}</h3>
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--success-fg)]"></span>
              <p className="text-xs font-medium text-ink-500 dark:text-ink-400">Online</p>
            </div>
          </div>
        </div>
        <button onClick={onClose} aria-label="Close messages" className="btn-icon btn-icon-sm">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>
      
      {/* Messages Area */}
      <div ref={messagesContainerRef} className="relative flex-1 space-y-4 overflow-y-auto bg-[var(--color-paper)] p-4 dark:bg-dark-bg md:p-6">
        {/* Subtle patterned background for professional feel */}
        <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.02] pointer-events-none" style={{ backgroundImage: "url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCI+CjxwYXRoIGQ9Ik0wIDBoNDB2NDBIMHoiIGZpbGw9Im5vbmUiLz4KPGNpcmNsZSBjeD0iMjAiIGN5PSIyMCIgcj0iMiIgZmlsbD0iIzAwMCIvPgo8L3N2Zz4=')" }}></div>
        {messagesStatus === "CanLoadMore" && (
          <div className="relative z-10 flex justify-center">
            <button type="button" onClick={handleLoadOlder} className="btn-ghost btn-sm">
              Load older messages
            </button>
          </div>
        )}
        {messagesStatus === "LoadingMore" && (
          <div className="relative z-10 flex justify-center py-2">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-ink-200 border-t-ink-500 dark:border-dark-border dark:border-t-ink-300" />
          </div>
        )}
        {messages.map((msg, index) => {
          const isMe = msg.senderId === currentUserId;

          // Date separator logic
          const msgDate = new Date(msg.createdAt);
          const prevMsgDate = index > 0 ? new Date(messages[index - 1].createdAt) : null;
          const showDate = !prevMsgDate || msgDate.toDateString() !== prevMsgDate.toDateString();

          let dateString = "";
          if (showDate) {
            const today = new Date();
            const yesterday = new Date();
            yesterday.setDate(yesterday.getDate() - 1);
            if (msgDate.toDateString() === today.toDateString()) {
              dateString = "Today";
            } else if (msgDate.toDateString() === yesterday.toDateString()) {
              dateString = "Yesterday";
            } else {
              dateString = msgDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
            }
          }

          return (
            <Fragment key={msg._id}>
              {showDate && (
                <div className="flex justify-center my-4 sticky top-2 z-10">
                  <span className="rounded-full border border-ink-200 bg-[var(--color-surface)] px-3 py-1 font-mono text-xs uppercase tracking-[0.1em] text-ink-500 dark:border-dark-border dark:text-ink-400">
                    {dateString}
                  </span>
                </div>
              )}
              <div className={`flex relative z-10 min-w-0 ${isMe ? "justify-end" : "justify-start"}`}>
                <div className={`relative min-w-0 max-w-[85%] break-words rounded-lg px-3.5 py-2.5 md:max-w-[70%] ${
                  isMe ? "bg-ink-900 text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900" 
                       : "rounded-tl-none border border-ink-200 bg-[var(--color-surface)] text-ink-900 dark:border-dark-border dark:text-ink-100"
                }`}>

                  {msg.attachmentUrl && (
                    <div className="mb-3">
                      {msg.attachmentUrl.match(/\.(jpg|jpeg|png|gif|webp)$/i) ? (
                        <div className="overflow-hidden rounded border border-black/5 dark:border-white/10">
                          <img src={msg.attachmentUrl} alt="Attachment" className="max-w-full max-h-64 object-cover hover:opacity-90 transition-opacity cursor-pointer" />
                        </div>
                      ) : (
                        <a href={msg.attachmentUrl} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-3 rounded-md p-3 transition-colors ${
                          isMe ? 'bg-white/15 text-white hover:bg-white/25' 
                               : 'border border-ink-200 bg-[var(--color-surface)] text-ink-800 hover:bg-ink-50 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-200 dark:hover:bg-dark-surface'
                        }`}>
                          <div className={`flex h-9 w-9 items-center justify-center rounded ${isMe ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-600 dark:bg-dark-surface-2 dark:text-ink-300'}`}>
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                          </div>
                          <span className="text-sm font-medium underline decoration-white/30 hover:decoration-white truncate max-w-[200px]">Document Attached</span>
                        </a>
                      )}
                    </div>
                  )}
                  <p className="whitespace-pre-wrap break-words text-[0.875rem] leading-relaxed">{sanitizeText(msg.text)}</p>
                  <p className={`mt-1.5 flex items-center justify-end gap-1 text-xs ${isMe ? "text-white/60 dark:text-ink-600" : "text-ink-500 dark:text-ink-400"}`}>
                    {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {isMe && (
                      <span className={msg.seen ? "text-white dark:text-ink-900" : "text-white/45 dark:text-ink-500"}>
                        <svg className="w-3.5 h-3.5" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14.5 4.5l-8 8-4-4" strokeLinecap="round" strokeLinejoin="round"/><path d="M17.5 4.5l-8 8-1.5-1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                      </span>
                    )}
                  </p>
                </div>
              </div>
            </Fragment>
          );
        })}
        <div ref={messagesEndRef} className="h-1" />
      </div>
      
      {/* Input Area */}
      <div className="z-10 border-t border-ink-200 bg-[var(--color-surface)] p-3 dark:border-dark-border md:p-4">
        {selectedFile && (
          <div className="mb-3 flex w-fit max-w-full items-center gap-3 rounded-md border border-ink-200 bg-ink-50 p-3 dark:border-dark-border dark:bg-dark-surface-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-ink-100 text-ink-600 dark:bg-dark-surface-2 dark:text-ink-300">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" /></svg>
            </div>
            <span className="flex-1 truncate text-[0.8125rem] font-medium text-ink-700 dark:text-ink-200">{selectedFile.name}</span>
            <button type="button" onClick={() => setSelectedFile(null)} className="btn-icon btn-icon-sm text-ink-500 dark:text-ink-400 hover:text-[var(--danger-fg)]"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
          </div>
        )}
        <div className="flex items-end gap-1.5 md:gap-2.5">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-icon shrink-0"
              title="Attach file"
            >
              <svg className="w-5 h-5 transform -rotate-45" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
              </svg>
            </button>
            <input
              type="file"
              ref={fileInputRef}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.[0]) setSelectedFile(e.target.files[0]);
              }}
            />
            <div className="relative">
              <button
                type="button"
                className="btn-icon shrink-0"
                title="Add emoji"
                aria-label="Add emoji"
                onClick={() => setShowEmoji((open) => !open)}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14.828 14.828a4 4 0 01-5.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </button>
              {showEmoji && (
                <div className="absolute bottom-12 left-0 z-20 grid w-64 grid-cols-8 gap-0.5 rounded-container border border-ink-200 bg-[var(--color-surface)] p-1.5 shadow-lg dark:border-dark-border">
                  {emojiPalette.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        setNewMessage((current) => current + emoji);
                        setShowEmoji(false);
                        textareaRef.current?.focus();
                      }}
                      className="rounded p-1 text-lg transition-colors hover:bg-ink-100 dark:hover:bg-dark-surface-2"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="flex max-h-[150px] min-w-0 flex-1 items-end overflow-hidden rounded-md border border-ink-300 bg-[var(--color-surface)] transition-[border-color,box-shadow] focus-within:border-ink-700 focus-within:ring-2 focus-within:ring-accent/15 dark:border-dark-border dark:focus-within:border-ink-300">
            <textarea
              ref={textareaRef}
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type your message..."
              rows={1}
              className="max-h-[120px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-3 py-3 leading-relaxed text-ink-900 placeholder:text-ink-500 focus:outline-none dark:text-ink-100 dark:placeholder:text-ink-400 md:px-4"
            />
          </div>
          <button 
            onClick={(e) => handleSend(e)}
            disabled={(!newMessage.trim() && !selectedFile) || isUploading}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors ${
              isUploading
                ? "cursor-wait bg-ink-900 text-[#F7F5EF] dark:bg-ink-50 dark:text-ink-900"
                : (!newMessage.trim() && !selectedFile)
                  ? "cursor-not-allowed border border-ink-200 bg-ink-100 text-ink-500 dark:border-dark-border dark:bg-dark-surface-2 dark:text-ink-400"
                  : "bg-ink-900 text-[#F7F5EF] hover:bg-ink-800 dark:bg-ink-50 dark:text-ink-900 dark:hover:bg-white"
            }`}
          >
            {isUploading ? (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              <svg className="w-5 h-5 transform translate-x-[1px]" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
