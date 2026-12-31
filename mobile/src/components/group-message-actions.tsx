import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { View } from "react-native";
import { canEditMessage, EDIT_WINDOW } from "@/src/lib/chat-layout";
import { ChatActionPanel, type ChatAction } from "./message-interactions";
import { ReactionMenu } from "./group-gestures";
import { useCampus } from "./campus-ui";

type Entry = {
  id: string;
  display_name: string;
  body: string;
  created_at: string;
  my_reaction?: string | null;
  content_type?: string;
  media_id?: string | null;
  original_name?: string;
  size_bytes?: number;
  localAttachment?: string;
  public_media?: boolean;
};
export function GroupMessageActions({
  post,
  mine,
  busy,
  pageY,
  blurTarget,
  react,
  close,
  edit,
  actions,
  announcement,
}: {
  announcement?: ReactNode;
  post: Entry;
  mine: boolean;
  busy: boolean;
  pageY: number;
  blurTarget?: RefObject<View | null>;
  react: (emoji: string | null) => void;
  close: () => void;
  edit?: (() => void) | undefined;
  actions: ChatAction[];
}) {
  const { t, line } = useCampus();
  const [expired, expire] = useState(!canEditMessage(post.created_at));
  useEffect(() => {
    const timer = setTimeout(
      () => expire(true),
      Math.max(0, Date.parse(post.created_at) + EDIT_WINDOW - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [post.created_at]);
  const options: ChatAction[] = [...actions];
  if (edit && mine && !post.media_id && !post.content_type && !expired)
    options.splice(1, 0, {
      key: "edit",
      label: "Edit",
      icon: "create-outline",
      action: edit,
    });
  return (
    <ChatActionPanel
      announcement={announcement}
      target={{
        id: post.id,
        body: post.body || "Attachment",
        mine,
        pageY,
        mediaType: post.content_type || null,
        mediaName: post.original_name || null,
        file: post.media_id ? { id: post.media_id, mime: post.content_type || "image/jpeg", public: post.public_media, local: post.localAttachment, name: post.original_name, size: post.size_bytes } : undefined,
      }}
      {...(blurTarget ? {blurTarget} : {})}
      busy={busy}
      peerName={post.display_name}
      onClose={close}
      menu={options.map((option) => ({
        ...option,
        action: () => {
          close();
          option.action();
        },
      }))}
    >
      <View
        style={{
          borderRadius: 25,
          backgroundColor: t.surface,
          borderColor: line,
          borderWidth: 1,
          width: "100%",
        }}
      >
        <ReactionMenu
          current={post.my_reaction}
          choose={(emoji) => {
            if (!busy) {
              close();
              react(emoji);
            }
          }}
        />
      </View>
    </ChatActionPanel>
  );
}
