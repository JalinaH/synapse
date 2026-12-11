/**
 * Supabase schema types, in the shape `supabase gen types typescript` emits.
 *
 * Written by hand to match supabase/migrations/. To regenerate from a local
 * stack (`supabase start`, which applies every migration):
 *
 *   supabase gen types typescript --local > src/lib/supabase/database.types.ts
 *
 * One deliberate difference from generated output: pgvector columns and
 * arguments accept `number[]`, which PostgREST takes as-is, as well as the
 * `string` form it returns.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Vector = string | number[];

export type Database = {
  public: {
    Tables: {
      notes: {
        Row: {
          id: string;
          user_id: string;
          content: string;
          tags: string[];
          embedding: Vector | null;
          embedding_status: "pending" | "indexed" | "failed";
          embedding_error: "credit_limit" | "empty" | "error" | null;
          embedding_claimed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          content: string;
          tags?: string[];
          embedding?: Vector | null;
          embedding_status?: "pending" | "indexed" | "failed";
          embedding_error?: "credit_limit" | "empty" | "error" | null;
          embedding_claimed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          content?: string;
          tags?: string[];
          embedding?: Vector | null;
          embedding_status?: "pending" | "indexed" | "failed";
          embedding_error?: "credit_limit" | "empty" | "error" | null;
          embedding_claimed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          // Copied from auth.users by the sign-up trigger (base schema migration).
          email: string | null;
          first_name: string | null;
          last_name: string | null;
          tier: string | null;
          credits_used: number;
          billing_start_date: string | null;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          subscription_status: string | null;
          subscription_current_period_end: string | null;
          created_at: string | null;
        };
        Insert: {
          id: string;
          email?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          tier?: string | null;
          credits_used?: number;
          billing_start_date?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          subscription_status?: string | null;
          subscription_current_period_end?: string | null;
          created_at?: string | null;
        };
        // Clients may only update names; billing columns are revoked
        // (20261209000000_lock_down_profile_billing.sql). The service-role
        // client used by the Stripe webhook can write the rest.
        Update: {
          first_name?: string | null;
          last_name?: string | null;
          tier?: string | null;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          subscription_status?: string | null;
          subscription_current_period_end?: string | null;
          billing_start_date?: string | null;
        };
        Relationships: [];
      };
      chat_threads: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          pinned: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          title?: string;
          pinned?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          pinned?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      chat_messages: {
        Row: {
          id: string;
          thread_id: string;
          user_id: string;
          role: "user" | "assistant";
          content: string;
          sources: Json | null;
          is_error: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          thread_id: string;
          user_id?: string;
          role: "user" | "assistant";
          content: string;
          sources?: Json | null;
          is_error?: boolean;
          created_at?: string;
        };
        // Messages are immutable.
        Update: never;
        Relationships: [
          {
            foreignKeyName: "chat_messages_thread_id_fkey";
            columns: ["thread_id"];
            isOneToOne: false;
            referencedRelation: "chat_threads";
            referencedColumns: ["id"];
          },
        ];
      };
      note_chunks: {
        Row: {
          id: string;
          note_id: string;
          user_id: string;
          chunk_index: number;
          content: string;
          embedding: Vector;
          fts: unknown;
          created_at: string;
        };
        // Written only by store_note_embeddings.
        Insert: never;
        Update: never;
        Relationships: [];
      };
      note_links: {
        Row: {
          source_id: string;
          target_id: string;
          user_id: string;
          created_at: string;
        };
        // Maintained by the notes_sync_links trigger; clients cannot write.
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "note_links_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "notes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "note_links_target_id_fkey";
            columns: ["target_id"];
            isOneToOne: false;
            referencedRelation: "notes";
            referencedColumns: ["id"];
          },
        ];
      };
      credit_ledger: {
        Row: {
          id: string;
          user_id: string;
          amount: number;
          reason: string;
          created_at: string;
          refunded_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      rate_limits: {
        Row: {
          user_id: string;
          bucket: string;
          window_start: string;
          request_count: number;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      consume_credits: {
        Args: { p_amount?: number; p_reason?: string };
        Returns: string;
      };
      refund_credits: {
        Args: { p_entry_id: string };
        Returns: boolean;
      };
      /** Service role only. */
      consume_credits_for: {
        Args: { p_user_id: string; p_amount?: number; p_reason?: string };
        Returns: string;
      };
      /** Service role only. */
      refund_credits_for: {
        Args: { p_user_id: string; p_entry_id: string };
        Returns: boolean;
      };
      claim_pending_embeddings: {
        Args: { p_limit?: number; p_lease_seconds?: number };
        Returns: { id: string; user_id: string; content: string }[];
      };
      store_note_embeddings: {
        Args: {
          p_note_id: string;
          p_content: string;
          p_embedding: Vector;
          p_chunks: Json;
        };
        Returns: boolean;
      };
      match_note_chunks: {
        Args: {
          query_embedding: Vector;
          query_text: string;
          match_threshold?: number;
          match_count?: number;
          candidate_count?: number;
          rrf_k?: number;
        };
        Returns: {
          chunk_id: string;
          note_id: string;
          chunk_index: number;
          content: string;
          similarity: number;
          score: number;
        }[];
      };
      extract_note_link_ids: {
        Args: { p_content: string };
        Returns: string[];
      };
      tier_credit_limit: {
        Args: { p_tier: string };
        Returns: number;
      };
      match_notes: {
        Args: { query_embedding: Vector; match_threshold: number; match_count: number };
        Returns: { id: string; content: string; similarity: number }[];
      };
      check_rate_limit: {
        Args: { p_bucket: string; p_max_requests: number; p_window_seconds: number };
        Returns: boolean;
      };
      check_ip_rate_limit: {
        Args: {
          p_key_hash: string;
          p_bucket: string;
          p_max_requests: number;
          p_window_seconds: number;
        };
        Returns: boolean;
      };
      user_note_tags: {
        Args: Record<string, never>;
        Returns: { tag: string }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

type PublicSchema = Database["public"];

export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> =
  PublicSchema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> =
  PublicSchema["Tables"][T]["Update"];

/** A Supabase client bound to this schema (server, browser or admin). */
export type AppSupabaseClient = import("@supabase/supabase-js").SupabaseClient<Database>;
