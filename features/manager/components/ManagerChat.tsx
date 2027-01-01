"use client";

import { useState } from "react";
import SideDrawer from "@/components/ui/SideDrawer";
import ManagerChatPanel from "@/features/manager/components/ManagerChatPanel";

type ManagerChatProps = {
  open: boolean;
  initialFocus: "field" | "dialog";
  onClose: () => void;
};

/**
 * The chat with the Manager Agent (#632): a drawer over the dashboard, the full screen on a phone.
 * The typed text lives here, so closing the drawer doesn't lose it.
 */
export default function ManagerChat({ open, initialFocus, onClose }: ManagerChatProps) {
  const [draft, setDraft] = useState("");
  return (
    <SideDrawer
      open={open}
      onClose={onClose}
      label="Chat with the Manager"
      initialFocus={initialFocus}
    >
      <ManagerChatPanel draft={draft} setDraft={setDraft} onClose={onClose} />
    </SideDrawer>
  );
}
