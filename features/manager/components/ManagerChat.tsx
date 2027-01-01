"use client";

import { useState } from "react";
import SideDrawer from "@/components/ui/SideDrawer";
import ManagerChatPanel from "@/features/manager/components/ManagerChatPanel";
import { useManagerChat } from "@/features/manager/hooks/useManagerChat";

type ManagerChatProps = {
  open: boolean;
  initialFocus: "field" | "dialog";
  onClose: () => void;
};

/**
 * The chat with the Manager Agent (#632): a drawer over the dashboard, the full screen on a phone.
 * The typed text and the chat's state live here, so closing the drawer doesn't lose them.
 */
export default function ManagerChat({ open, initialFocus, onClose }: ManagerChatProps) {
  const [draft, setDraft] = useState("");
  // Kept until the Manager has it; what was typed meanwhile stays.
  const chat = useManagerChat(open, (sent) =>
    setDraft((current) => (current.trim() === sent ? "" : current)),
  );
  const close = () => {
    chat.leave();
    onClose();
  };
  return (
    <SideDrawer
      open={open}
      onClose={close}
      label="Chat with the Manager"
      initialFocus={initialFocus}
    >
      <ManagerChatPanel chat={chat} draft={draft} setDraft={setDraft} onClose={close} />
    </SideDrawer>
  );
}
