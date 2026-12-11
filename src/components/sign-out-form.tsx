"use client";

import { signOut } from "@/app/actions";
import { clearAllChatStorage } from "@/lib/chat-storage";

/**
 * Sign-out form that clears browser-stored chat history before ending the
 * session, so the next person on a shared browser cannot see it.
 */
export function SignOutForm({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <form
      className={className}
      action={async () => {
        clearAllChatStorage();
        await signOut();
      }}
    >
      {children}
    </form>
  );
}
