// Row and enum shapes the pages read. Originally generated from the Supabase schema (kept
// under supabase/migrations as an archive); now the documented shape of the Firestore views.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ai_conversations: {
        Row: {
          buyer_id: string
          created_at: string
          id: string
          last_message_at: string
          service_code: string
          title: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          id?: string
          last_message_at?: string
          service_code: string
          title?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          id?: string
          last_message_at?: string
          service_code?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversations_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_conversations_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "ai_services"
            referencedColumns: ["code"]
          },
        ]
      }
      ai_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          expires_at: string
          id: number
          role: string
        }
        ComputedFields: never
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          expires_at?: string
          id?: never
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          expires_at?: string
          id?: never
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_services: {
        Row: {
          code: string
          description: string
          enabled: boolean
          input_cost_usd_per_mtok: number | null
          kind: string
          model: string
          name: string
          output_cost_usd_per_mtok: number | null
          provider: string
          sort_order: number
          system_prompt: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          description: string
          enabled?: boolean
          input_cost_usd_per_mtok?: number | null
          kind: string
          model?: string
          name: string
          output_cost_usd_per_mtok?: number | null
          provider?: string
          sort_order?: number
          system_prompt: string
          updated_at?: string
        }
        Update: {
          code?: string
          description?: string
          enabled?: boolean
          input_cost_usd_per_mtok?: number | null
          kind?: string
          model?: string
          name?: string
          output_cost_usd_per_mtok?: number | null
          provider?: string
          sort_order?: number
          system_prompt?: string
          updated_at?: string
        }
        Relationships: []
      }
      ai_usage: {
        Row: {
          buyer_id: string
          conversation_id: string | null
          created_at: string
          finished_at: string | null
          id: string
          input_chars: number
          input_tokens: number | null
          output_chars: number
          output_tokens: number | null
          service_code: string
          status: string
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          conversation_id?: string | null
          created_at?: string
          finished_at?: string | null
          id?: string
          input_chars?: number
          input_tokens?: number | null
          output_chars?: number
          output_tokens?: number | null
          service_code: string
          status?: string
          subscription_id: string
        }
        Update: {
          buyer_id?: string
          conversation_id?: string | null
          created_at?: string
          finished_at?: string | null
          id?: string
          input_chars?: number
          input_tokens?: number | null
          output_chars?: number
          output_tokens?: number | null
          service_code?: string
          status?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "ai_services"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "ai_usage_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          entity_id: string
          entity_type: string
          id: number
          metadata: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: never
          metadata?: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: never
          metadata?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      buyer_prices: {
        Row: {
          created_at: string
          created_by: string
          id: string
          price_kes_cents: number
          retired_at: string | null
          service_type_id: string
          turnaround_minutes: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          price_kes_cents: number
          retired_at?: string | null
          service_type_id: string
          turnaround_minutes: number
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          price_kes_cents?: number
          retired_at?: string | null
          service_type_id?: string
          turnaround_minutes?: number
        }
        Relationships: [
          {
            foreignKeyName: "buyer_prices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buyer_prices_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          assignment_id: string
          blocked_reason: string | null
          body: string | null
          created_at: string
          flag_reason: string | null
          id: string
          order_id: string
          sender_id: string
          sender_role: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          blocked_reason?: string | null
          body?: string | null
          created_at?: string
          flag_reason?: string | null
          id?: string
          order_id: string
          sender_id: string
          sender_role: string
        }
        Update: {
          assignment_id?: string
          blocked_reason?: string | null
          body?: string | null
          created_at?: string
          flag_reason?: string | null
          id?: string
          order_id?: string
          sender_id?: string
          sender_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "order_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_uploads: {
        Row: {
          assignment_id: string
          created_at: string
          id: string
          incoming_path: string
          message_id: string | null
          mime_type: string
          order_id: string
          original_filename: string
          purged_at: string | null
          rejection_reason: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          sha256: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          storage_path: string | null
          uploader_id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          created_at?: string
          id?: string
          incoming_path: string
          message_id?: string | null
          mime_type: string
          order_id: string
          original_filename: string
          purged_at?: string | null
          rejection_reason?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          uploader_id: string
        }
        Update: {
          assignment_id?: string
          created_at?: string
          id?: string
          incoming_path?: string
          message_id?: string | null
          mime_type?: string
          order_id?: string
          original_filename?: string
          purged_at?: string | null
          rejection_reason?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          uploader_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_uploads_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "order_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_uploads_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "chat_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_uploads_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_uploads_uploader_id_fkey"
            columns: ["uploader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      claim_events: {
        Row: {
          actor_id: string | null
          actor_role: string
          claim_id: string
          created_at: string
          event: string
          id: number
          note: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_role: string
          claim_id: string
          created_at?: string
          event: string
          id?: never
          note?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_role?: string
          claim_id?: string
          created_at?: string
          event?: string
          id?: never
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "claim_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "claim_events_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "claims"
            referencedColumns: ["id"]
          },
        ]
      }
      claims: {
        Row: {
          buyer_id: string | null
          category: Database["public"]["Enums"]["claim_category"]
          description: string
          id: string
          opened_at: string
          order_id: string | null
          reference_key: string | null
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          seller_action: string | null
          seller_id: string | null
          seller_responded_at: string | null
          seller_response: string | null
          seller_response_due_at: string | null
          severity: Database["public"]["Enums"]["claim_severity"]
          source: string
          status: Database["public"]["Enums"]["claim_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          buyer_id?: string | null
          category: Database["public"]["Enums"]["claim_category"]
          description: string
          id?: string
          opened_at?: string
          order_id?: string | null
          reference_key?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          seller_action?: string | null
          seller_id?: string | null
          seller_responded_at?: string | null
          seller_response?: string | null
          seller_response_due_at?: string | null
          severity?: Database["public"]["Enums"]["claim_severity"]
          source?: string
          status?: Database["public"]["Enums"]["claim_status"]
          updated_at?: string
        }
        Update: {
          buyer_id?: string | null
          category?: Database["public"]["Enums"]["claim_category"]
          description?: string
          id?: string
          opened_at?: string
          order_id?: string | null
          reference_key?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          seller_action?: string | null
          seller_id?: string | null
          seller_responded_at?: string | null
          seller_response?: string | null
          seller_response_due_at?: string | null
          severity?: Database["public"]["Enums"]["claim_severity"]
          source?: string
          status?: Database["public"]["Enums"]["claim_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "claims_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "claims_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "claims_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "claims_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_ledger: {
        Row: {
          amount_kes_cents: number
          buyer_id: string
          created_at: string
          created_by: string | null
          entry_type: Database["public"]["Enums"]["credit_entry_type"]
          external_reference: string | null
          id: number
          idempotency_key: string
          note: string | null
          order_id: string | null
          provider_record_id: string | null
          refund_method: string | null
        }
        ComputedFields: never
        Insert: {
          amount_kes_cents: number
          buyer_id: string
          created_at?: string
          created_by?: string | null
          entry_type: Database["public"]["Enums"]["credit_entry_type"]
          external_reference?: string | null
          id?: never
          idempotency_key: string
          note?: string | null
          order_id?: string | null
          provider_record_id?: string | null
          refund_method?: string | null
        }
        Update: {
          amount_kes_cents?: number
          buyer_id?: string
          created_at?: string
          created_by?: string | null
          entry_type?: Database["public"]["Enums"]["credit_entry_type"]
          external_reference?: string | null
          id?: never
          idempotency_key?: string
          note?: string | null
          order_id?: string | null
          provider_record_id?: string | null
          refund_method?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credit_ledger_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_ledger_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_ledger_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_ledger_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "provider_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_ledger_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "unused_payment_records"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_topup_requests: {
        Row: {
          buyer_id: string
          claimed_amount: number
          created_at: string
          credit_record_id: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          payer_note: string
          request_id: string
          status: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          claimed_amount: number
          created_at?: string
          credit_record_id?: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          payer_note?: string
          request_id: string
          status?: string
          transaction_id: string
        }
        Update: {
          buyer_id?: string
          claimed_amount?: number
          created_at?: string
          credit_record_id?: string | null
          currency?: Database["public"]["Enums"]["currency_code"]
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          payer_note?: string
          request_id?: string
          status?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_topup_requests_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_topup_requests_credit_record_id_fkey"
            columns: ["credit_record_id"]
            isOneToOne: false
            referencedRelation: "provider_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_topup_requests_credit_record_id_fkey"
            columns: ["credit_record_id"]
            isOneToOne: false
            referencedRelation: "unused_payment_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_topup_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      document_uploads: {
        Row: {
          buyer_id: string
          created_at: string
          expires_at: string
          files_removed_at: string | null
          id: string
          incoming_path: string
          mime_type: string
          order_id: string | null
          original_filename: string
          rejection_reason: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          sha256: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          storage_path: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          expires_at?: string
          files_removed_at?: string | null
          id?: string
          incoming_path: string
          mime_type: string
          order_id?: string | null
          original_filename: string
          rejection_reason?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          expires_at?: string
          files_removed_at?: string | null
          id?: string
          incoming_path?: string
          mime_type?: string
          order_id?: string | null
          original_filename?: string
          rejection_reason?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_uploads_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_uploads_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          created_at: string
          deleted_at: string | null
          id: string
          mime_type: string
          order_id: string
          original_filename: string
          purged_at: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          sha256: string
          size_bytes: number
          storage_path: string
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          mime_type: string
          order_id: string
          original_filename: string
          purged_at?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256: string
          size_bytes: number
          storage_path: string
          uploaded_by: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          mime_type?: string
          order_id?: string
          original_filename?: string
          purged_at?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string
          size_bytes?: number
          storage_path?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "documents_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_rates: {
        Row: {
          created_at: string
          id: number
          kes_per_usdt: number
          set_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          kes_per_usdt: number
          set_by: string
        }
        Update: {
          created_at?: string
          id?: never
          kes_per_usdt?: number
          set_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "exchange_rates_set_by_fkey"
            columns: ["set_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      homework_messages: {
        Row: {
          amount_cents: number | null
          body: string | null
          created_at: string
          from_admin: boolean
          id: string
          kind: string
          payment_method: string | null
          payment_reference: string | null
          request_id: string
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number | null
          body?: string | null
          created_at?: string
          from_admin: boolean
          id?: string
          kind: string
          payment_method?: string | null
          payment_reference?: string | null
          request_id: string
          sender_id?: string | null
        }
        Update: {
          amount_cents?: number | null
          body?: string | null
          created_at?: string
          from_admin?: boolean
          id?: string
          kind?: string
          payment_method?: string | null
          payment_reference?: string | null
          request_id?: string
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "homework_messages_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "homework_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homework_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      homework_requests: {
        Row: {
          agreed_cents: number | null
          awaiting_reply_from: string
          buyer_id: string
          client_request_id: string
          closed_reason: string | null
          confirmed_by: string | null
          created_at: string
          currency: string
          due_at: string
          files_removed_at: string | null
          id: string
          last_activity_at: string
          notes: string | null
          paid_at: string | null
          paid_cents: number | null
          paid_method: string | null
          paid_reference: string | null
          payment_claimed_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          agreed_cents?: number | null
          awaiting_reply_from?: string
          buyer_id: string
          client_request_id: string
          closed_reason?: string | null
          confirmed_by?: string | null
          created_at?: string
          currency: string
          due_at: string
          files_removed_at?: string | null
          id?: string
          last_activity_at?: string
          notes?: string | null
          paid_at?: string | null
          paid_cents?: number | null
          paid_method?: string | null
          paid_reference?: string | null
          payment_claimed_at?: string | null
          status?: string
        }
        Update: {
          agreed_cents?: number | null
          awaiting_reply_from?: string
          buyer_id?: string
          client_request_id?: string
          closed_reason?: string | null
          confirmed_by?: string | null
          created_at?: string
          currency?: string
          due_at?: string
          files_removed_at?: string | null
          id?: string
          last_activity_at?: string
          notes?: string | null
          paid_at?: string | null
          paid_cents?: number | null
          paid_method?: string | null
          paid_reference?: string | null
          payment_claimed_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "homework_requests_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homework_requests_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      homework_uploads: {
        Row: {
          created_at: string
          id: string
          incoming_path: string
          mime_type: string
          original_filename: string
          rejection_reason: string | null
          request_id: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          sha256: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          storage_path: string | null
          uploader_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          incoming_path: string
          mime_type: string
          original_filename: string
          rejection_reason?: string | null
          request_id?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          uploader_id: string
        }
        Update: {
          created_at?: string
          id?: string
          incoming_path?: string
          mime_type?: string
          original_filename?: string
          rejection_reason?: string | null
          request_id?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          uploader_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "homework_uploads_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: true
            referencedRelation: "homework_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "homework_uploads_uploader_id_fkey"
            columns: ["uploader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_heartbeats: {
        Row: {
          failures: number
          job: string
          ran_at: string
        }
        ComputedFields: never
        Insert: {
          failures?: number
          job: string
          ran_at?: string
        }
        Update: {
          failures?: number
          job?: string
          ran_at?: string
        }
        Relationships: []
      }
      job_leases: {
        Row: {
          job: string
          locked_until: string
        }
        ComputedFields: never
        Insert: {
          job: string
          locked_until: string
        }
        Update: {
          job?: string
          locked_until?: string
        }
        Relationships: []
      }
      job_runs: {
        Row: {
          duration_ms: number
          error: string | null
          finished_at: string
          id: number
          job: string
          ok: boolean
          started_at: string
          summary: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          duration_ms?: number
          error?: string | null
          finished_at?: string
          id?: never
          job: string
          ok: boolean
          started_at?: string
          summary?: NonNullable<Json>
        }
        Update: {
          duration_ms?: number
          error?: string | null
          finished_at?: string
          id?: never
          job?: string
          ok?: boolean
          started_at?: string
          summary?: NonNullable<Json>
        }
        Relationships: []
      }
      ledger_journal: {
        Row: {
          actor_id: string | null
          buyer_id: string | null
          created_at: string
          currency: string | null
          currency_amount: number | null
          event: Database["public"]["Enums"]["ledger_event"]
          id: number
          idempotency_key: string
          order_id: string | null
          posted_xid: unknown
          seller_id: string | null
          source_id: string
          source_table: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          buyer_id?: string | null
          created_at?: string
          currency?: string | null
          currency_amount?: number | null
          event: Database["public"]["Enums"]["ledger_event"]
          id?: never
          idempotency_key: string
          order_id?: string | null
          posted_xid?: unknown
          seller_id?: string | null
          source_id: string
          source_table: string
        }
        Update: {
          actor_id?: string | null
          buyer_id?: string | null
          created_at?: string
          currency?: string | null
          currency_amount?: number | null
          event?: Database["public"]["Enums"]["ledger_event"]
          id?: never
          idempotency_key?: string
          order_id?: string | null
          posted_xid?: unknown
          seller_id?: string | null
          source_id?: string
          source_table?: string
        }
        Relationships: [
          {
            foreignKeyName: "ledger_journal_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_journal_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_journal_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_journal_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_lines: {
        Row: {
          account: Database["public"]["Enums"]["ledger_account"]
          amount_kes_cents: number
          id: number
          journal_id: number
        }
        ComputedFields: never
        Insert: {
          account: Database["public"]["Enums"]["ledger_account"]
          amount_kes_cents: number
          id?: never
          journal_id: number
        }
        Update: {
          account?: Database["public"]["Enums"]["ledger_account"]
          amount_kes_cents?: number
          id?: never
          journal_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "ledger_lines_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "ledger_journal"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_settings: {
        Row: {
          booking_open: boolean
          id: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          booking_open?: boolean
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          booking_open?: boolean
          id?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          attempts: number
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          dedupe_key: string
          id: string
          kind: string
          last_error: string | null
          read_at: string | null
          scheduled_for: string
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key: string
          id?: string
          kind: string
          last_error?: string | null
          read_at?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          body?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string
          id?: string
          kind?: string
          last_error?: string | null
          read_at?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_assignments: {
        Row: {
          agreed_rate_kes_cents: number
          assigned_at: string
          id: string
          order_id: string
          release_reason: Database["public"]["Enums"]["release_reason"] | null
          released_at: string | null
          seller_id: string
          upload_due_at: string
        }
        ComputedFields: never
        Insert: {
          agreed_rate_kes_cents: number
          assigned_at?: string
          id?: string
          order_id: string
          release_reason?: Database["public"]["Enums"]["release_reason"] | null
          released_at?: string | null
          seller_id: string
          upload_due_at: string
        }
        Update: {
          agreed_rate_kes_cents?: number
          assigned_at?: string
          id?: string
          order_id?: string
          release_reason?: Database["public"]["Enums"]["release_reason"] | null
          released_at?: string | null
          seller_id?: string
          upload_due_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_assignments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_assignments_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_charges: {
        Row: {
          buyer_id: string
          created_at: string
          credit_applied_kes_cents: number
          kes_per_usdt: number
          order_id: string
          payment_due_at: string | null
          price_kes_cents: number
          price_usdt: number
          settled_at: string | null
          updated_at: string
          voided_at: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          credit_applied_kes_cents?: number
          kes_per_usdt: number
          order_id: string
          payment_due_at?: string | null
          price_kes_cents: number
          price_usdt: number
          settled_at?: string | null
          updated_at?: string
          voided_at?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          credit_applied_kes_cents?: number
          kes_per_usdt?: number
          order_id?: string
          payment_due_at?: string | null
          price_kes_cents?: number
          price_usdt?: number
          settled_at?: string | null
          updated_at?: string
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_charges_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_charges_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_status_history: {
        Row: {
          changed_by: string | null
          created_at: string
          from_status: Database["public"]["Enums"]["order_status"] | null
          id: number
          order_id: string
          reason: string | null
          seller_id: string | null
          to_status: Database["public"]["Enums"]["order_status"]
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: never
          order_id: string
          reason?: string | null
          seller_id?: string | null
          to_status: Database["public"]["Enums"]["order_status"]
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: never
          order_id?: string
          reason?: string | null
          seller_id?: string | null
          to_status?: Database["public"]["Enums"]["order_status"]
        }
        Relationships: [
          {
            foreignKeyName: "order_status_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_status_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_status_history_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          access_basis: Database["public"]["Enums"]["access_basis"] | null
          access_granted_at: string | null
          assigned_seller_id: string | null
          buyer_deadline_at: string
          buyer_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          delivered_at: string | null
          evidence_note: string
          id: string
          order_number: number
          reports_submitted_at: string | null
          requires_screenshot: boolean
          review_ends_at: string | null
          service_type_id: string
          status: Database["public"]["Enums"]["order_status"]
          turnaround_minutes: number | null
          updated_at: string
          upload_due_at: string | null
        }
        ComputedFields: never
        Insert: {
          access_basis?: Database["public"]["Enums"]["access_basis"] | null
          access_granted_at?: string | null
          assigned_seller_id?: string | null
          buyer_deadline_at: string
          buyer_id: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          evidence_note?: string
          id?: string
          order_number?: never
          reports_submitted_at?: string | null
          requires_screenshot?: boolean
          review_ends_at?: string | null
          service_type_id: string
          status?: Database["public"]["Enums"]["order_status"]
          turnaround_minutes?: number | null
          updated_at?: string
          upload_due_at?: string | null
        }
        Update: {
          access_basis?: Database["public"]["Enums"]["access_basis"] | null
          access_granted_at?: string | null
          assigned_seller_id?: string | null
          buyer_deadline_at?: string
          buyer_id?: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          evidence_note?: string
          id?: string
          order_number?: never
          reports_submitted_at?: string | null
          requires_screenshot?: boolean
          review_ends_at?: string | null
          service_type_id?: string
          status?: Database["public"]["Enums"]["order_status"]
          turnaround_minutes?: number | null
          updated_at?: string
          upload_due_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_assigned_seller_id_fkey"
            columns: ["assigned_seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
        ]
      }
      pay_later_accounts: {
        Row: {
          approved_at: string
          approved_by: string
          buyer_id: string
          status: Database["public"]["Enums"]["pay_later_status"]
          status_reason: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string
          approved_by: string
          buyer_id: string
          status?: Database["public"]["Enums"]["pay_later_status"]
          status_reason?: string | null
          updated_at?: string
        }
        Update: {
          approved_at?: string
          approved_by?: string
          buyer_id?: string
          status?: Database["public"]["Enums"]["pay_later_status"]
          status_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pay_later_accounts_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_later_accounts_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pay_later_requests: {
        Row: {
          buyer_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
        }
        Update: {
          buyer_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pay_later_requests_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_later_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_evidence_uploads: {
        Row: {
          buyer_id: string
          created_at: string
          expires_at: string
          id: string
          incoming_path: string
          mime_type: string
          order_id: string
          payment_id: string | null
          rejection_reason: string | null
          sha256: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          storage_path: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          expires_at?: string
          id?: string
          incoming_path: string
          mime_type: string
          order_id: string
          payment_id?: string | null
          rejection_reason?: string | null
          sha256?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          incoming_path?: string
          mime_type?: string
          order_id?: string
          payment_id?: string | null
          rejection_reason?: string | null
          sha256?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_evidence_uploads_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_evidence_uploads_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_evidence_uploads_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "open_payment_mismatches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_evidence_uploads_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          instructions: string
          name: string
          provider: string
          receiver: string
          retired_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id?: string
          instructions?: string
          name: string
          provider?: string
          receiver: string
          retired_at?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          instructions?: string
          name?: string
          provider?: string
          receiver?: string
          retired_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_requests: {
        Row: {
          amount: number
          buyer_id: string
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          instructions: string
          kes_per_usdt: number
          method_name: string
          order_id: string
          payment_method_id: string
          provider: string
          receiver: string
          settles_kes_cents: number
          superseded_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          buyer_id: string
          created_at?: string
          currency: Database["public"]["Enums"]["currency_code"]
          id?: string
          instructions: string
          kes_per_usdt: number
          method_name: string
          order_id: string
          payment_method_id: string
          provider: string
          receiver: string
          settles_kes_cents: number
          superseded_at?: string | null
        }
        Update: {
          amount?: number
          buyer_id?: string
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          instructions?: string
          kes_per_usdt?: number
          method_name?: string
          order_id?: string
          payment_method_id?: string
          provider?: string
          receiver?: string
          settles_kes_cents?: number
          superseded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_requests_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_requests_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_requests_payment_method_id_fkey"
            columns: ["payment_method_id"]
            isOneToOne: false
            referencedRelation: "payment_methods"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_reviews: {
        Row: {
          created_at: string
          note: string
          payment_id: string
          reviewed_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          note: string
          payment_id: string
          reviewed_by: string
        }
        Update: {
          created_at?: string
          note?: string
          payment_id?: string
          reviewed_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_reviews_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "open_payment_mismatches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_reviews_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_reviews_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          buyer_id: string
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          evidence_storage_path: string | null
          expected_amount: number
          expected_receiver: string
          failure_reason: string | null
          id: string
          order_id: string
          paid_at: string | null
          provider: string
          provider_record_id: string | null
          provider_transaction_id: string
          received_amount: number | null
          received_by: string | null
          received_currency: Database["public"]["Enums"]["currency_code"] | null
          request_id: string | null
          status: Database["public"]["Enums"]["payment_status"]
          updated_at: string
          verification_source:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          currency: Database["public"]["Enums"]["currency_code"]
          evidence_storage_path?: string | null
          expected_amount: number
          expected_receiver: string
          failure_reason?: string | null
          id?: string
          order_id: string
          paid_at?: string | null
          provider: string
          provider_record_id?: string | null
          provider_transaction_id: string
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          request_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
          verification_source?:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          evidence_storage_path?: string | null
          expected_amount?: number
          expected_receiver?: string
          failure_reason?: string | null
          id?: string
          order_id?: string
          paid_at?: string | null
          provider?: string
          provider_record_id?: string | null
          provider_transaction_id?: string
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          request_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
          verification_source?:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "provider_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "unused_payment_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "payment_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_services: {
        Row: {
          message_quota: number
          plan_id: string
          service_code: string
        }
        ComputedFields: never
        Insert: {
          message_quota: number
          plan_id: string
          service_code: string
        }
        Update: {
          message_quota?: number
          plan_id?: string
          service_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_services_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_services_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "ai_services"
            referencedColumns: ["code"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string
          id: string
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
          status: Database["public"]["Enums"]["account_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string
          id: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          status?: Database["public"]["Enums"]["account_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          full_name?: string
          id?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          status?: Database["public"]["Enums"]["account_status"]
          updated_at?: string
        }
        Relationships: []
      }
      provider_sync_state: {
        Row: {
          last_attempt_at: string | null
          last_error: string | null
          last_record_count: number | null
          last_success_at: string | null
          next_allowed_at: string
          provider: string
        }
        ComputedFields: never
        Insert: {
          last_attempt_at?: string | null
          last_error?: string | null
          last_record_count?: number | null
          last_success_at?: string | null
          next_allowed_at?: string
          provider: string
        }
        Update: {
          last_attempt_at?: string | null
          last_error?: string | null
          last_record_count?: number | null
          last_success_at?: string | null
          next_allowed_at?: string
          provider?: string
        }
        Relationships: []
      }
      provider_transaction_uses: {
        Row: {
          buyer_id: string
          created_at: string
          payment_id: string | null
          record_id: string
          used_as: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          payment_id?: string | null
          record_id: string
          used_as: string
        }
        Update: {
          buyer_id?: string
          created_at?: string
          payment_id?: string | null
          record_id?: string
          used_as?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_transaction_uses_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_transaction_uses_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "open_payment_mismatches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_transaction_uses_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_transaction_uses_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: true
            referencedRelation: "provider_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_transaction_uses_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: true
            referencedRelation: "unused_payment_records"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_transactions: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          note: string | null
          paid_at: string
          payer_name: string | null
          provider: string
          receiver: string
          recorded_by: string | null
          source: Database["public"]["Enums"]["verification_source"]
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          currency: string
          id?: string
          note?: string | null
          paid_at: string
          payer_name?: string | null
          provider: string
          receiver: string
          recorded_by?: string | null
          source: Database["public"]["Enums"]["verification_source"]
          transaction_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          note?: string | null
          paid_at?: string
          payer_name?: string | null
          provider?: string
          receiver?: string
          recorded_by?: string | null
          source?: Database["public"]["Enums"]["verification_source"]
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_transactions_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      report_uploads: {
        Row: {
          created_at: string
          id: string
          incoming_path: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_id: string
          original_filename: string
          rejection_reason: string | null
          report_id: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          seller_id: string
          sha256: string | null
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          storage_path: string | null
          submitted_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          incoming_path: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_id: string
          original_filename: string
          rejection_reason?: string | null
          report_id?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          seller_id: string
          sha256?: string | null
          size_bytes: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          submitted_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          incoming_path?: string
          kind?: Database["public"]["Enums"]["report_kind"]
          mime_type?: string
          order_id?: string
          original_filename?: string
          rejection_reason?: string | null
          report_id?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          seller_id?: string
          sha256?: string | null
          size_bytes?: number
          status?: Database["public"]["Enums"]["upload_status"]
          storage_path?: string | null
          submitted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_uploads_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_uploads_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: true
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_uploads_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_id: string
          original_filename: string
          purged_at: string | null
          scan_status: Database["public"]["Enums"]["scan_status"]
          scanned_at: string | null
          seller_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          superseded_at: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_id: string
          original_filename: string
          purged_at?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          seller_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          superseded_at?: string | null
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["report_kind"]
          mime_type?: string
          order_id?: string
          original_filename?: string
          purged_at?: string | null
          scan_status?: Database["public"]["Enums"]["scan_status"]
          scanned_at?: string | null
          seller_id?: string
          sha256?: string
          size_bytes?: number
          storage_path?: string
          superseded_at?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "reports_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_applications: {
        Row: {
          created_at: string
          delivery_minutes: number | null
          experience: string
          id: string
          phone: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["application_status"]
          telegram_username: string | null
          tools_description: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_minutes?: number | null
          experience: string
          id?: string
          phone: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          telegram_username?: string | null
          tools_description: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          delivery_minutes?: number | null
          experience?: string
          id?: string
          phone?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          telegram_username?: string | null
          tools_description?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_applications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_earnings: {
        Row: {
          amount_kes_cents: number
          created_at: string
          hold_reason: string | null
          id: string
          order_id: string
          payout_id: string | null
          seller_id: string
          status: Database["public"]["Enums"]["earning_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_kes_cents: number
          created_at?: string
          hold_reason?: string | null
          id?: string
          order_id: string
          payout_id?: string | null
          seller_id: string
          status?: Database["public"]["Enums"]["earning_status"]
          updated_at?: string
        }
        Update: {
          amount_kes_cents?: number
          created_at?: string
          hold_reason?: string | null
          id?: string
          order_id?: string
          payout_id?: string | null
          seller_id?: string
          status?: Database["public"]["Enums"]["earning_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_earnings_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_earnings_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "seller_payouts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_earnings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_payouts: {
        Row: {
          amount_kes_cents: number
          created_at: string
          external_reference: string
          id: string
          method: string
          note: string | null
          paid_at: string
          recorded_by: string
          seller_id: string
        }
        ComputedFields: never
        Insert: {
          amount_kes_cents: number
          created_at?: string
          external_reference: string
          id?: string
          method: string
          note?: string | null
          paid_at: string
          recorded_by: string
          seller_id: string
        }
        Update: {
          amount_kes_cents?: number
          created_at?: string
          external_reference?: string
          id?: string
          method?: string
          note?: string | null
          paid_at?: string
          recorded_by?: string
          seller_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_payouts_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_payouts_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_profiles: {
        Row: {
          approved_at: string
          approved_by: string
          created_at: string
          delivery_minutes: number | null
          status: Database["public"]["Enums"]["seller_status"]
          suspended_at: string | null
          suspension_reason: string | null
          telegram_chat_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string
          approved_by: string
          created_at?: string
          delivery_minutes?: number | null
          status?: Database["public"]["Enums"]["seller_status"]
          suspended_at?: string | null
          suspension_reason?: string | null
          telegram_chat_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          approved_at?: string
          approved_by?: string
          created_at?: string
          delivery_minutes?: number | null
          status?: Database["public"]["Enums"]["seller_status"]
          suspended_at?: string | null
          suspension_reason?: string | null
          telegram_chat_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_profiles_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      seller_rates: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          rate_kes_cents: number
          seller_id: string
          service_type_id: string
          status: Database["public"]["Enums"]["rate_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          rate_kes_cents: number
          seller_id: string
          service_type_id: string
          status?: Database["public"]["Enums"]["rate_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          rate_kes_cents?: number
          seller_id?: string
          service_type_id?: string
          status?: Database["public"]["Enums"]["rate_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "seller_rates_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_rates_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seller_rates_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
        ]
      }
      service_types: {
        Row: {
          code: string
          created_at: string
          description: string
          id: string
          is_active: boolean
          name: string
          required_report_kinds: Database["public"]["Enums"]["report_kind"][]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          description?: string
          id?: string
          is_active?: boolean
          name: string
          required_report_kinds: Database["public"]["Enums"]["report_kind"][]
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string
          id?: string
          is_active?: boolean
          name?: string
          required_report_kinds?: Database["public"]["Enums"]["report_kind"][]
          updated_at?: string
        }
        Relationships: []
      }
      subscription_plans: {
        Row: {
          active: boolean
          code: string
          created_at: string
          description: string
          duration_days: number
          id: string
          name: string
          price_kes_cents: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          description?: string
          duration_days: number
          id?: string
          name: string
          price_kes_cents: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          description?: string
          duration_days?: number
          id?: string
          name?: string
          price_kes_cents?: number
          updated_at?: string
        }
        Relationships: []
      }
      subscription_services: {
        Row: {
          message_quota: number
          service_code: string
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          message_quota: number
          service_code: string
          subscription_id: string
        }
        Update: {
          message_quota?: number
          service_code?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_services_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "ai_services"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subscription_services_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          buyer_id: string
          cancelled_at: string | null
          cancelled_reason: string | null
          created_at: string
          credit_entry_id: number | null
          ends_at: string
          expiry_reminder_sent_at: string | null
          granted_by: string | null
          id: string
          note: string | null
          plan_id: string
          plan_name: string
          price_kes_cents: number
          source: string
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          cancelled_at?: string | null
          cancelled_reason?: string | null
          created_at?: string
          credit_entry_id?: number | null
          ends_at: string
          expiry_reminder_sent_at?: string | null
          granted_by?: string | null
          id?: string
          note?: string | null
          plan_id: string
          plan_name: string
          price_kes_cents: number
          source: string
          starts_at?: string
        }
        Update: {
          buyer_id?: string
          cancelled_at?: string | null
          cancelled_reason?: string | null
          created_at?: string
          credit_entry_id?: number | null
          ends_at?: string
          expiry_reminder_sent_at?: string | null
          granted_by?: string | null
          id?: string
          note?: string | null
          plan_id?: string
          plan_name?: string
          price_kes_cents?: number
          source?: string
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_credit_entry_id_fkey"
            columns: ["credit_entry_id"]
            isOneToOne: true
            referencedRelation: "credit_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      support_conversations: {
        Row: {
          awaiting_reply: boolean
          created_at: string
          display_name: string
          id: string
          key_hash: string
          last_message_at: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          awaiting_reply?: boolean
          created_at?: string
          display_name: string
          id?: string
          key_hash: string
          last_message_at?: string
          status?: string
          user_id?: string | null
        }
        Update: {
          awaiting_reply?: boolean
          created_at?: string
          display_name?: string
          id?: string
          key_hash?: string
          last_message_at?: string
          status?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_conversations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      support_messages: {
        Row: {
          body: string
          conversation_id: string
          created_at: string
          from_admin: boolean
          id: string
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          conversation_id: string
          created_at?: string
          from_admin: boolean
          id?: string
          sender_id?: string | null
        }
        Update: {
          body?: string
          conversation_id?: string
          created_at?: string
          from_admin?: boolean
          id?: string
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "support_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      telegram_link_codes: {
        Row: {
          code: string
          created_at: string
          expires_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          expires_at: string
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          expires_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "telegram_link_codes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      buyer_credit_balances: {
        Row: {
          balance_kes_cents: number | null
          buyer_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "credit_ledger_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_balances: {
        Row: {
          account: Database["public"]["Enums"]["ledger_account"] | null
          balance_kes_cents: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      open_payment_mismatches: {
        Row: {
          buyer_id: string | null
          created_at: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          evidence_storage_path: string | null
          expected_amount: number | null
          expected_receiver: string | null
          failure_reason: string | null
          id: string | null
          order_id: string | null
          paid_at: string | null
          provider: string | null
          provider_record_id: string | null
          provider_transaction_id: string | null
          received_amount: number | null
          received_by: string | null
          received_currency: Database["public"]["Enums"]["currency_code"] | null
          request_id: string | null
          status: Database["public"]["Enums"]["payment_status"] | null
          updated_at: string | null
          verification_source:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_id?: string | null
          created_at?: string | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          evidence_storage_path?: string | null
          expected_amount?: number | null
          expected_receiver?: string | null
          failure_reason?: string | null
          id?: string | null
          order_id?: string | null
          paid_at?: string | null
          provider?: string | null
          provider_record_id?: string | null
          provider_transaction_id?: string | null
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          request_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"] | null
          updated_at?: string | null
          verification_source?:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          buyer_id?: string | null
          created_at?: string | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          evidence_storage_path?: string | null
          expected_amount?: number | null
          expected_receiver?: string | null
          failure_reason?: string | null
          id?: string | null
          order_id?: string | null
          paid_at?: string | null
          provider?: string | null
          provider_record_id?: string | null
          provider_transaction_id?: string | null
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          request_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"] | null
          updated_at?: string | null
          verification_source?:
            | Database["public"]["Enums"]["verification_source"]
            | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "provider_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_provider_record_id_fkey"
            columns: ["provider_record_id"]
            isOneToOne: false
            referencedRelation: "unused_payment_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "payment_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      unused_payment_records: {
        Row: {
          amount: number | null
          claimed_by_pending_payment: boolean | null
          created_at: string | null
          currency: string | null
          id: string | null
          note: string | null
          paid_at: string | null
          payer_name: string | null
          provider: string | null
          receiver: string | null
          recorded_by: string | null
          source: Database["public"]["Enums"]["verification_source"] | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          claimed_by_pending_payment?: never
          created_at?: string | null
          currency?: string | null
          id?: string | null
          note?: string | null
          paid_at?: string | null
          payer_name?: string | null
          provider?: string | null
          receiver?: string | null
          recorded_by?: string | null
          source?: Database["public"]["Enums"]["verification_source"] | null
          transaction_id?: string | null
        }
        Update: {
          amount?: number | null
          claimed_by_pending_payment?: never
          created_at?: string | null
          currency?: string | null
          id?: string | null
          note?: string | null
          paid_at?: string | null
          payer_name?: string | null
          provider?: string | null
          receiver?: string | null
          recorded_by?: string | null
          source?: Database["public"]["Enums"]["verification_source"] | null
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_transactions_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      abandoned_uploads_due: {
        Args: { p_limit?: number }
        Returns: {
          incoming_path: string
          storage_path: string
          upload_id: string
        }[]
      }
      admin_account_contact: {
        Args: { p_user_id: string }
        Returns: {
          email: string
          phone: string
        }[]
      }
      admin_adjust_credit: {
        Args: {
          p_amount_kes_cents: number
          p_buyer_id: string
          p_note: string
          p_request_id: string
        }
        Returns: undefined
      }
      admin_ai_cost_report: {
        Args: { p_days?: number }
        Returns: {
          estimated_cost_usd: number
          input_cost_usd_per_mtok: number
          input_tokens: number
          messages: number
          messages_with_tokens: number
          output_cost_usd_per_mtok: number
          output_tokens: number
          service_code: string
          service_name: string
        }[]
      }
      admin_ai_services: {
        Args: Record<PropertyKey, never>
        Returns: {
          code: string
          description: string
          enabled: boolean
          kind: string
          model: string
          name: string
          provider: string
          sort_order: number
          system_prompt: string
        }[]
      }
      admin_cancel_order: {
        Args: { p_order_id: string; p_reason: string }
        Returns: number
      }
      admin_cancel_subscription: {
        Args: { p_reason: string; p_subscription_id: string }
        Returns: undefined
      }
      admin_chat: {
        Args: { p_order_id: string }
        Returns: {
          attachment_id: string
          attachment_mime: string
          attachment_name: string
          attachment_scan: Database["public"]["Enums"]["scan_status"]
          attachment_size: number
          blocked_reason: string
          body: string
          created_at: string
          flag_reason: string
          message_id: string
          sender_role: string
        }[]
      }
      admin_confirm_payment: {
        Args: {
          p_amount?: number
          p_currency?: Database["public"]["Enums"]["currency_code"]
          p_paid_at?: string
          p_payment_id: string
          p_receiver?: string
          p_record_mismatch?: boolean
        }
        Returns: string
      }
      admin_credit_notes: {
        Args: { p_buyer_id: string }
        Returns: {
          entry_id: number
          note: string
        }[]
      }
      admin_credit_record: {
        Args: { p_buyer_id: string; p_note: string; p_record_id: string }
        Returns: number
      }
      admin_decline_pay_later_request: {
        Args: { p_buyer_id: string; p_reason: string }
        Returns: undefined
      }
      admin_dismiss_mismatch: {
        Args: { p_note: string; p_payment_id: string }
        Returns: undefined
      }
      admin_find_buyers: {
        Args: { p_search?: string }
        Returns: {
          balance_kes_cents: number
          buyer_id: string
          email: string
          full_name: string
          phone: string
        }[]
      }
      admin_flagged_chats: {
        Args: Record<PropertyKey, never>
        Returns: {
          blocked_count: number
          flagged_count: number
          last_at: string
          order_id: string
          order_number: number
        }[]
      }
      admin_fulfil_topup: {
        Args: { p_note: string; p_topup_id: string }
        Returns: number
      }
      admin_fulfil_topup_with_receipt: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_note: string
          p_paid_at: string
          p_receiver: string
          p_topup_id: string
        }
        Returns: number
      }
      admin_grant_subscription: {
        Args: {
          p_buyer_id: string
          p_days?: number
          p_note: string
          p_plan_id: string
        }
        Returns: string
      }
      admin_homework_accept: { Args: { p_id: string }; Returns: undefined }
      admin_homework_close: {
        Args: { p_id: string; p_reason?: string }
        Returns: undefined
      }
      admin_homework_confirm_payment: {
        Args: {
          p_id: string
          p_method: string
          p_note?: string
          p_reference: string
        }
        Returns: undefined
      }
      admin_homework_file: {
        Args: { p_id: string }
        Returns: {
          original_filename: string
          scan_status: string
          storage_path: string
        }[]
      }
      admin_homework_list: {
        Args: { p_status?: string }
        Returns: {
          agreed_cents: number
          awaiting_reply_from: string
          buyer_name: string
          currency: string
          due_at: string
          id: string
          last_activity_at: string
          latest_offer_cents: number
          notes: string
          status: string
        }[]
      }
      admin_homework_offer: {
        Args: { p_amount_cents: number; p_id: string }
        Returns: undefined
      }
      admin_homework_send: {
        Args: { p_body: string; p_id: string }
        Returns: undefined
      }
      admin_late_jobs: {
        Args: Record<PropertyKey, never>
        Returns: {
          due_at: string
          kind: string
          order_id: string
          order_number: number
          seller_id: string
          seller_name: string
        }[]
      }
      admin_ledger_check: {
        Args: Record<PropertyKey, never>
        Returns: {
          check_name: string
          difference_count: number
          passed: boolean
        }[]
      }
      admin_order_queue: {
        Args: Record<PropertyKey, never>
        Returns: {
          buyer_deadline_at: string
          buyer_name: string
          document_scan: string
          free_checkers: number
          order_id: string
          order_number: number
          payment_pending: boolean
          reports_submitted: boolean
          seller_id: string
          seller_name: string
          service_name: string
          status: Database["public"]["Enums"]["order_status"]
          upload_due_at: string
        }[]
      }
      admin_pay_later_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          buyer_id: string
          buyer_name: string
          next_due_at: string
          outstanding_kes_cents: number
          overdue: number
          paid_orders: number
          repeat_buyer: boolean
          status: string
          status_reason: string
          unpaid: number
        }[]
      }
      admin_pay_later_requests: {
        Args: Record<PropertyKey, never>
        Returns: {
          buyer_id: string
          buyer_name: string
          created_at: string
          overdue: number
          paid_orders: number
          request_id: string
          unpaid: number
        }[]
      }
      admin_payout_history: {
        Args: { p_limit?: number }
        Returns: {
          amount_kes_cents: number
          external_reference: string
          id: string
          method: string
          note: string
          paid_at: string
          seller_id: string
          seller_name: string
        }[]
      }
      admin_pending_scans: {
        Args: Record<PropertyKey, never>
        Returns: {
          item_id: string
          kind: string
          order_id: string
          order_number: number
          original_filename: string
          size_bytes: number
          waiting_since: string
        }[]
      }
      admin_plans: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          code: string
          description: string
          duration_days: number
          name: string
          plan_id: string
          price_kes_cents: number
          services: Json
          subscribers: number
        }[]
      }
      admin_quote_record_credit: {
        Args: { p_buyer_id: string; p_record_id: string }
        Returns: number
      }
      admin_record_cash_refund: {
        Args: {
          p_amount_kes_cents: number
          p_buyer_id: string
          p_external_reference: string
          p_method: string
          p_note: string
          p_request_id: string
        }
        Returns: undefined
      }
      admin_record_chat_scan: {
        Args: { p_clean: boolean; p_note: string; p_upload_id: string }
        Returns: undefined
      }
      admin_record_document_scan: {
        Args: { p_clean: boolean; p_document_id: string; p_note: string }
        Returns: undefined
      }
      admin_record_payout: {
        Args: {
          p_expected_kes_cents: number
          p_method: string
          p_note?: string
          p_paid_at?: string
          p_reference: string
          p_seller_id: string
        }
        Returns: string
      }
      admin_record_receipt: {
        Args: {
          p_amount: number
          p_buyer_id: string
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_note: string
          p_paid_at: string
          p_receiver: string
          p_transaction_id: string
        }
        Returns: number
      }
      admin_record_report_scan: {
        Args: { p_clean: boolean; p_note: string; p_upload_id: string }
        Returns: string
      }
      admin_reject_payment: {
        Args: { p_payment_id: string; p_reason: string }
        Returns: undefined
      }
      admin_reject_topup: {
        Args: { p_reason: string; p_topup_id: string }
        Returns: undefined
      }
      admin_release_order: {
        Args: { p_order_id: string; p_reason: string }
        Returns: undefined
      }
      admin_resolve_claim: {
        Args: { p_action: string; p_claim_id: string; p_note: string }
        Returns: undefined
      }
      admin_sales_report: {
        Args: { p_days?: number }
        Returns: {
          completed_orders: number
          day: string
          margin_kes_cents: number
          sales_kes_cents: number
          seller_cost_kes_cents: number
        }[]
      }
      admin_save_ai_service: {
        Args: {
          p_code: string
          p_description: string
          p_enabled: boolean
          p_model: string
          p_name: string
          p_provider: string
          p_system_prompt: string
        }
        Returns: undefined
      }
      admin_save_plan: {
        Args: {
          p_active: boolean
          p_code: string
          p_description: string
          p_duration_days: number
          p_name: string
          p_plan_id?: string
          p_price_kes_cents: number
          p_services: Json
        }
        Returns: string
      }
      admin_scan_file: {
        Args: { p_item_id: string; p_kind: string }
        Returns: {
          mime_type: string
          original_filename: string
          storage_path: string
        }[]
      }
      admin_seller_balances: {
        Args: Record<PropertyKey, never>
        Returns: {
          held_kes_cents: number
          last_payout_at: string
          paid_kes_cents: number
          payable_kes_cents: number
          seller_id: string
          seller_name: string
          status: string
        }[]
      }
      admin_seller_performance: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_delivery_minutes: number
          complaints: number
          completed_jobs: number
          missed_deadlines: number
          missed_last_30_days: number
          on_time_percent: number
          seller_id: string
          seller_name: string
          status: string
        }[]
      }
      admin_set_ai_service_costs: {
        Args: {
          p_code: string
          p_input_usd_per_mtok: number
          p_output_usd_per_mtok: number
        }
        Returns: undefined
      }
      admin_set_booking: { Args: { p_open: boolean }; Returns: undefined }
      admin_set_pay_later: {
        Args: { p_action: string; p_buyer_id: string; p_reason?: string }
        Returns: undefined
      }
      admin_subscription_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_subscriptions: number
          failed_30d: number
          messages_30d: number
          revenue_30d_kes_cents: number
          sold_30d: number
        }[]
      }
      admin_subscriptions: {
        Args: { p_limit?: number }
        Returns: {
          buyer_id: string
          buyer_name: string
          cancelled_reason: string
          ends_at: string
          id: string
          messages_used: number
          note: string
          plan_name: string
          price_kes_cents: number
          source: string
          starts_at: string
          status: string
        }[]
      }
      admin_support_close: {
        Args: { p_conversation_id: string }
        Returns: undefined
      }
      admin_support_conversations: {
        Args: Record<PropertyKey, never>
        Returns: {
          awaiting_reply: boolean
          display_name: string
          id: string
          is_account: boolean
          last_body: string
          last_message_at: string
          status: string
        }[]
      }
      admin_support_reply: {
        Args: { p_body: string; p_conversation_id: string }
        Returns: undefined
      }
      admin_support_thread: {
        Args: { p_conversation_id: string }
        Returns: {
          body: string
          created_at: string
          display_name: string
          from_admin: boolean
          id: string
          status: string
        }[]
      }
      admin_system_health: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_topups: {
        Args: { p_status?: string }
        Returns: {
          buyer_email: string
          buyer_id: string
          buyer_name: string
          claimed_amount: number
          created_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          decided_at: string
          decision_note: string
          id: string
          payer_note: string
          record_amount: number
          record_currency: string
          record_id: string
          record_paid_at: string
          record_payer: string
          record_receiver: string
          record_used: boolean
          status: string
          transaction_id: string
        }[]
      }
      admin_unpaid_pay_later: {
        Args: Record<PropertyKey, never>
        Returns: {
          amount_kes_cents: number
          buyer_id: string
          buyer_name: string
          delivered_at: string
          order_id: string
          order_number: number
          payment_due_at: string
          status: string
        }[]
      }
      announce_available_orders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      apply_credit: {
        Args: { p_amount_kes_cents: number; p_order_id: string }
        Returns: string
      }
      begin_ai_message: {
        Args: { p_content: string; p_conversation_id: string }
        Returns: {
          history: Json
          model: string
          provider: string
          service_code: string
          system_prompt: string
          usage_id: string
        }[]
      }
      book_order: {
        Args: {
          p_delivery_minutes: number
          p_order_id: string
          p_rate_id: string
        }
        Returns: string
      }
      buy_subscription: {
        Args: {
          p_expected_price_kes_cents: number
          p_plan_id: string
          p_request_id: string
        }
        Returns: string
      }
      buyer_ai_conversations: {
        Args: { p_service: string }
        Returns: {
          expires_at: string
          id: string
          last_message_at: string
          title: string
        }[]
      }
      buyer_ai_messages: {
        Args: { p_conversation_id: string }
        Returns: {
          content: string
          created_at: string
          expires_at: string
          id: number
          role: string
        }[]
      }
      buyer_ai_services: {
        Args: Record<PropertyKey, never>
        Returns: {
          code: string
          description: string
          ends_at: string
          kind: string
          name: string
          remaining: number
        }[]
      }
      buyer_claims: {
        Args: { p_order_id?: string }
        Returns: {
          category: Database["public"]["Enums"]["claim_category"]
          claim_id: string
          description: string
          opened_at: string
          order_id: string
          order_number: number
          resolution_note: string
          resolved_at: string
          review_ends_at: string
          seller_action: string
          seller_response_due_at: string
          status: Database["public"]["Enums"]["claim_status"]
        }[]
      }
      buyer_create_homework: {
        Args: {
          p_currency: string
          p_due_at: string
          p_notes: string
          p_offer_cents: number
          p_request_id: string
          p_upload_id: string
        }
        Returns: string
      }
      buyer_homework_accept: { Args: { p_id: string }; Returns: undefined }
      buyer_homework_close: { Args: { p_id: string }; Returns: undefined }
      buyer_homework_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          agreed_cents: number
          awaiting_reply_from: string
          created_at: string
          currency: string
          due_at: string
          id: string
          last_activity_at: string
          notes: string
          status: string
        }[]
      }
      buyer_homework_offer: {
        Args: { p_amount_cents: number; p_id: string }
        Returns: undefined
      }
      buyer_homework_pay: {
        Args: {
          p_id: string
          p_method: string
          p_note: string
          p_reference: string
        }
        Returns: undefined
      }
      buyer_homework_send: {
        Args: { p_body: string; p_id: string }
        Returns: undefined
      }
      buyer_order_reports: {
        Args: { p_order_id: string }
        Returns: {
          delivered_at: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_number: number
          report_id: string
          size_bytes: number
          storage_path: string
          version: number
        }[]
      }
      buyer_pay_later: {
        Args: Record<PropertyKey, never>
        Returns: {
          max_unpaid: number
          next_due_at: string
          overdue: number
          reason: string
          repeat_buyer: boolean
          status: string
          unpaid: number
        }[]
      }
      buyer_pay_later_request: {
        Args: Record<PropertyKey, never>
        Returns: {
          blocked_reason: string
          can_request: boolean
          declined_note: string
          is_open: boolean
        }[]
      }
      buyer_plans: {
        Args: Record<PropertyKey, never>
        Returns: {
          code: string
          description: string
          duration_days: number
          name: string
          plan_id: string
          price_kes_cents: number
          services: Json
        }[]
      }
      buyer_request_pay_later: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      buyer_request_topup: {
        Args: {
          p_amount: number
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_payer_note: string
          p_request_id: string
          p_transaction_id: string
        }
        Returns: string
      }
      buyer_subscriptions: {
        Args: Record<PropertyKey, never>
        Returns: {
          ends_at: string
          id: string
          plan_name: string
          services: Json
          source: string
          starts_at: string
          status: string
        }[]
      }
      buyer_topups: {
        Args: Record<PropertyKey, never>
        Returns: {
          claimed_amount: number
          created_at: string
          credited_kes_cents: number
          currency: Database["public"]["Enums"]["currency_code"]
          decided_at: string
          decision_note: string
          id: string
          status: string
          transaction_id: string
        }[]
      }
      cancel_order: { Args: { p_order_id: string }; Returns: undefined }
      cancel_unpaid_orders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      chat_attachment: {
        Args: { p_upload_id: string }
        Returns: {
          mime_type: string
          original_filename: string
          storage_path: string
        }[]
      }
      chat_messages_for: {
        Args: { p_order_id: string }
        Returns: {
          attachment_id: string
          attachment_mime: string
          attachment_ready: boolean
          attachment_size: number
          body: string
          created_at: string
          message_id: string
          sender: string
        }[]
      }
      chat_state: {
        Args: { p_order_id: string }
        Returns: {
          can_write: boolean
          order_number: number
          seat: string
        }[]
      }
      claim_job: {
        Args: { p_job: string; p_lease_seconds?: number }
        Returns: boolean
      }
      claim_outbound: {
        Args: { p_channels: string[]; p_limit?: number }
        Returns: {
          body: string
          channel: string
          chat_id: string
          email: string
          notification_id: string
          title: string
        }[]
      }
      claim_provider_sync: {
        Args: { p_interval_seconds: number; p_provider: string }
        Returns: boolean
      }
      close_claim_as_buyer: { Args: { p_claim_id: string }; Returns: undefined }
      create_check_type: {
        Args: {
          p_code: string
          p_description: string
          p_name: string
          p_required_report_kinds: Database["public"]["Enums"]["report_kind"][]
        }
        Returns: string
      }
      create_telegram_link_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      decide_seller_rate: {
        Args: { p_approve: boolean; p_note: string; p_rate_id: string }
        Returns: string
      }
      delete_ai_conversation: {
        Args: { p_conversation_id: string }
        Returns: undefined
      }
      due_deadlines: { Args: { p_limit?: number }; Returns: string[] }
      fail_ai_message: { Args: { p_usage_id: string }; Returns: undefined }
      files_due_for_purge: {
        Args: { p_days: number; p_limit?: number }
        Returns: {
          bucket: string
          file_id: string
          kind: string
          path: string
        }[]
      }
      finish_ai_message: {
        Args: {
          p_content: string
          p_input_tokens?: number
          p_output_tokens?: number
          p_usage_id: string
        }
        Returns: undefined
      }
      finish_provider_sync: {
        Args: {
          p_error?: string
          p_provider: string
          p_record_count?: number
          p_retry_after_seconds?: number
        }
        Returns: undefined
      }
      homework_expired: {
        Args: { p_limit?: number }
        Returns: {
          id: string
          incoming_path: string
          kind: string
          storage_path: string
        }[]
      }
      homework_request: {
        Args: { p_id: string }
        Returns: {
          agreed_cents: number
          awaiting_reply_from: string
          buyer_id: string
          buyer_name: string
          closed_reason: string
          created_at: string
          currency: string
          due_at: string
          file_name: string
          file_scan_status: string
          has_file: boolean
          id: string
          last_activity_at: string
          notes: string
          paid_at: string
          paid_cents: number
          paid_method: string
          paid_reference: string
          payment_claimed_at: string
          status: string
        }[]
      }
      homework_thread: {
        Args: { p_id: string }
        Returns: {
          amount_cents: number
          body: string
          created_at: string
          from_admin: boolean
          id: string
          kind: string
          payment_method: string
          payment_reference: string
        }[]
      }
      link_telegram: {
        Args: { p_chat_id: string; p_code: string }
        Returns: string
      }
      notify_deadlines_near: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      open_claim: {
        Args: {
          p_category: Database["public"]["Enums"]["claim_category"]
          p_description: string
          p_order_id?: string
        }
        Returns: string
      }
      order_timeline: {
        Args: { p_order_id: string }
        Returns: {
          created_at: string
          to_status: Database["public"]["Enums"]["order_status"]
        }[]
      }
      place_order: {
        Args: {
          p_evidence_note: string
          p_exchange_rate_id: number
          p_price_id: string
          p_requires_screenshot: boolean
          p_upload_id: string
        }
        Returns: string
      }
      process_order_deadline: { Args: { p_order_id: string }; Returns: string }
      process_payment_dues: { Args: Record<PropertyKey, never>; Returns: Json }
      propose_seller_rate: {
        Args: { p_rate_kes_cents: number; p_service_type_id: string }
        Returns: string
      }
      prune_job_runs: { Args: Record<PropertyKey, never>; Returns: number }
      purge_expired_ai_chats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      purge_support_chats: { Args: Record<PropertyKey, never>; Returns: number }
      raise_payment_cases: { Args: Record<PropertyKey, never>; Returns: number }
      record_chat_inspection: {
        Args: {
          p_accepted: boolean
          p_reason?: string
          p_scan_status: Database["public"]["Enums"]["scan_status"]
          p_sha256: string
          p_storage_path?: string
          p_upload_id: string
        }
        Returns: undefined
      }
      record_chat_scan: {
        Args: {
          p_status: Database["public"]["Enums"]["scan_status"]
          p_upload_id: string
        }
        Returns: undefined
      }
      record_document_scan: {
        Args: {
          p_document_id: string
          p_status: Database["public"]["Enums"]["scan_status"]
        }
        Returns: undefined
      }
      record_evidence_inspection: {
        Args: {
          p_accepted: boolean
          p_reason?: string
          p_sha256: string
          p_storage_path?: string
          p_upload_id: string
        }
        Returns: undefined
      }
      record_file_purged: {
        Args: { p_file_id: string; p_kind: string }
        Returns: undefined
      }
      record_homework_inspection: {
        Args: {
          p_accepted: boolean
          p_reason?: string
          p_scan_status: Database["public"]["Enums"]["scan_status"]
          p_sha256: string
          p_storage_path?: string
          p_upload_id: string
        }
        Returns: undefined
      }
      record_homework_removed: {
        Args: { p_id: string; p_kind: string }
        Returns: undefined
      }
      record_job_result: {
        Args: {
          p_duration_ms: number
          p_error?: string
          p_job: string
          p_ok: boolean
          p_summary: Json
        }
        Returns: undefined
      }
      record_job_run: {
        Args: { p_failures: number; p_job: string }
        Returns: undefined
      }
      record_outbound_result: {
        Args: { p_error?: string; p_notification_id: string; p_ok: boolean }
        Returns: undefined
      }
      record_provider_transaction: {
        Args: {
          p_amount: number
          p_currency: string
          p_paid_at: string
          p_payer_name?: string
          p_provider: string
          p_receiver: string
          p_transaction_id: string
        }
        Returns: string
      }
      record_report_inspection: {
        Args: {
          p_accepted: boolean
          p_reason?: string
          p_scan_status: Database["public"]["Enums"]["scan_status"]
          p_sha256: string
          p_storage_path?: string
          p_upload_id: string
        }
        Returns: undefined
      }
      record_report_scan: {
        Args: {
          p_status: Database["public"]["Enums"]["scan_status"]
          p_upload_id: string
        }
        Returns: string
      }
      record_system_fault: {
        Args: { p_key: string; p_summary: string }
        Returns: boolean
      }
      record_upload_inspection: {
        Args: {
          p_accepted: boolean
          p_reason?: string
          p_scan_status: Database["public"]["Enums"]["scan_status"]
          p_sha256: string
          p_storage_path?: string
          p_upload_id: string
        }
        Returns: undefined
      }
      record_upload_removed: {
        Args: { p_upload_id: string }
        Returns: undefined
      }
      register_chat_upload: {
        Args: {
          p_filename: string
          p_mime_type: string
          p_order_id: string
          p_size_bytes: number
        }
        Returns: {
          incoming_path: string
          upload_id: string
        }[]
      }
      register_evidence_upload: {
        Args: { p_mime_type: string; p_order_id: string; p_size_bytes: number }
        Returns: {
          incoming_path: string
          upload_id: string
        }[]
      }
      register_homework_upload: {
        Args: { p_filename: string; p_mime_type: string; p_size_bytes: number }
        Returns: {
          incoming_path: string
          upload_id: string
        }[]
      }
      register_report_upload: {
        Args: {
          p_filename: string
          p_kind: Database["public"]["Enums"]["report_kind"]
          p_mime_type: string
          p_order_id: string
          p_size_bytes: number
        }
        Returns: {
          incoming_path: string
          upload_id: string
        }[]
      }
      register_upload: {
        Args: { p_filename: string; p_mime_type: string; p_size_bytes: number }
        Returns: {
          incoming_path: string
          upload_id: string
        }[]
      }
      reinstate_seller: {
        Args: { p_note: string; p_seller_id: string }
        Returns: undefined
      }
      reject_correction: {
        Args: { p_claim_id: string; p_note: string }
        Returns: undefined
      }
      respond_to_claim: {
        Args: { p_claim_id: string; p_note: string }
        Returns: undefined
      }
      retire_buyer_price: { Args: { p_price_id: string }; Returns: undefined }
      retire_payment_method: {
        Args: { p_method_id: string }
        Returns: undefined
      }
      review_seller_application: {
        Args: { p_application_id: string; p_approve: boolean; p_note: string }
        Returns: string
      }
      seller_booking_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_jobs: number
          blocker: string
          delivery_minutes: number
          missed_today: number
        }[]
      }
      seller_claims: {
        Args: { p_order_id?: string }
        Returns: {
          category: Database["public"]["Enums"]["claim_category"]
          claim_id: string
          description: string
          opened_at: string
          order_id: string
          order_number: number
          resolution_note: string
          resolved_at: string
          seller_action: string
          seller_response: string
          seller_response_due_at: string
          status: Database["public"]["Enums"]["claim_status"]
        }[]
      }
      seller_job_documents: {
        Args: { p_order_id: string }
        Returns: {
          document_id: string
          mime_type: string
          order_number: number
          size_bytes: number
          storage_path: string
        }[]
      }
      seller_jobs: {
        Args: { p_order_id?: string }
        Returns: {
          assigned_at: string
          assignment_id: string
          buyer_deadline_at: string
          claim_status: Database["public"]["Enums"]["claim_status"]
          completed_at: string
          delivered_at: string
          evidence_note: string
          order_id: string
          order_number: number
          order_status: Database["public"]["Enums"]["order_status"]
          rate_kes_cents: number
          release_reason: Database["public"]["Enums"]["release_reason"]
          released_at: string
          reports_submitted_at: string
          required_reports: string[]
          requires_screenshot: boolean
          review_ends_at: string
          service_name: string
          upload_due_at: string
        }[]
      }
      seller_open_jobs: {
        Args: Record<PropertyKey, never>
        Returns: {
          buyer_deadline_at: string
          latest_upload_at: string
          order_id: string
          order_number: number
          rate_id: string
          rate_kes_cents: number
          required_reports: string[]
          requires_screenshot: boolean
          service_name: string
        }[]
      }
      seller_report_files: {
        Args: { p_order_id: string }
        Returns: {
          delivered_at: string
          filename: string
          kind: Database["public"]["Enums"]["report_kind"]
          rejection_reason: string
          scan_status: Database["public"]["Enums"]["scan_status"]
          size_bytes: number
          status: Database["public"]["Enums"]["upload_status"]
          submitted_at: string
          upload_id: string
          uploaded_at: string
          version: number
        }[]
      }
      seller_telegram_linked: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      send_chat_message: {
        Args: { p_body: string; p_order_id: string; p_upload_id?: string }
        Returns: {
          outcome: string
          reason: string
        }[]
      }
      send_daily_summary: { Args: Record<PropertyKey, never>; Returns: string }
      send_subscription_expiry_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      set_buyer_price: {
        Args: {
          p_price_kes_cents: number
          p_service_type_id: string
          p_turnaround_minutes: number
        }
        Returns: string
      }
      set_check_type_active: {
        Args: { p_active: boolean; p_service_type_id: string }
        Returns: undefined
      }
      set_delivery_time: {
        Args: { p_delivery_minutes: number }
        Returns: undefined
      }
      set_exchange_rate: { Args: { p_kes_per_usdt: number }; Returns: number }
      set_payment_method: {
        Args: {
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_instructions: string
          p_name: string
          p_provider?: string
          p_receiver: string
        }
        Returns: string
      }
      set_seller_rate: {
        Args: {
          p_note: string
          p_rate_kes_cents: number
          p_seller_id: string
          p_service_type_id: string
        }
        Returns: string
      }
      start_ai_conversation: { Args: { p_service: string }; Returns: string }
      submit_payment: {
        Args: {
          p_evidence_upload_id?: string
          p_request_id: string
          p_transaction_id: string
        }
        Returns: string
      }
      submit_reports: {
        Args: { p_note?: string; p_order_id: string }
        Returns: string
      }
      submit_seller_application: {
        Args: {
          p_delivery_minutes: number
          p_experience: string
          p_phone: string
          p_rates: Json
          p_telegram_username: string
          p_tools_description: string
        }
        Returns: string
      }
      support_send: {
        Args: {
          p_body: string
          p_key_hash: string
          p_name: string
          p_user_id: string
        }
        Returns: string
      }
      support_thread: {
        Args: { p_key_hash: string }
        Returns: {
          body: string
          created_at: string
          from_admin: boolean
          id: string
          status: string
        }[]
      }
      suspend_seller: {
        Args: { p_reason: string; p_seller_id: string }
        Returns: undefined
      }
      unlink_telegram: { Args: Record<PropertyKey, never>; Returns: undefined }
      use_pay_later: { Args: { p_order_id: string }; Returns: string }
      verify_pending_payment: {
        Args: { p_payment_id: string }
        Returns: string
      }
      withdraw_payment: { Args: { p_payment_id: string }; Returns: undefined }
      withdraw_seller_application: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
    }
    Enums: {
      access_basis: "verified_payment" | "pay_later" | "website_credit"
      account_status: "active" | "suspended"
      application_status: "pending" | "approved" | "rejected" | "withdrawn"
      claim_category:
        | "missing_report"
        | "incorrect_report"
        | "quality"
        | "suspected_fake_report"
        | "privacy_leak"
        | "other"
        | "payment_problem"
        | "cash_refund_demand"
        | "system_fault"
      claim_severity: "standard" | "serious"
      claim_status:
        | "open"
        | "seller_responded"
        | "upheld"
        | "rejected"
        | "withdrawn"
        | "corrected"
        | "escalated"
        | "resolved"
      credit_entry_type:
        | "cancellation_credit"
        | "order_spend"
        | "admin_adjustment"
        | "cash_refund"
        | "payment_credit"
        | "subscription_spend"
      currency_code: "KES" | "USDT"
      earning_status: "pending" | "held" | "payable" | "paid" | "voided"
      ledger_account:
        | "cash"
        | "order_funds"
        | "buyer_receivable"
        | "buyer_credit"
        | "seller_payable"
        | "sales"
        | "seller_cost"
        | "credit_adjustments"
      ledger_event:
        | "payment_received"
        | "credit_spent"
        | "money_credited"
        | "cancellation_credit"
        | "credit_adjusted"
        | "cash_refunded"
        | "sale"
        | "seller_earning"
        | "seller_earning_reversed"
        | "seller_payout"
        | "debt_cancelled"
        | "subscription_sale"
      notification_channel: "in_app" | "email" | "telegram"
      notification_status: "queued" | "sent" | "failed" | "cancelled"
      order_status:
        | "awaiting_payment"
        | "available"
        | "assigned"
        | "delivered"
        | "completed"
        | "cancelled"
      pay_later_status: "approved" | "suspended" | "revoked"
      payment_status: "pending" | "verified" | "mismatch" | "rejected"
      rate_status: "proposed" | "approved" | "rejected" | "superseded"
      release_reason:
        | "missed_deadline"
        | "seller_withdrew"
        | "order_cancelled"
        | "admin_action"
        | "seller_suspended"
      report_kind: "ai_report" | "similarity_report" | "screenshot"
      scan_status: "pending" | "clean" | "infected" | "failed"
      seller_status: "active" | "suspended"
      upload_status: "awaiting" | "verified" | "rejected" | "used"
      user_role: "buyer" | "seller" | "admin"
      verification_source: "provider_record" | "admin_manual"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      access_basis: ["verified_payment", "pay_later", "website_credit"],
      account_status: ["active", "suspended"],
      application_status: ["pending", "approved", "rejected", "withdrawn"],
      claim_category: [
        "missing_report",
        "incorrect_report",
        "quality",
        "suspected_fake_report",
        "privacy_leak",
        "other",
        "payment_problem",
        "cash_refund_demand",
        "system_fault",
      ],
      claim_severity: ["standard", "serious"],
      claim_status: [
        "open",
        "seller_responded",
        "upheld",
        "rejected",
        "withdrawn",
        "corrected",
        "escalated",
        "resolved",
      ],
      credit_entry_type: [
        "cancellation_credit",
        "order_spend",
        "admin_adjustment",
        "cash_refund",
        "payment_credit",
        "subscription_spend",
      ],
      currency_code: ["KES", "USDT"],
      earning_status: ["pending", "held", "payable", "paid", "voided"],
      ledger_account: [
        "cash",
        "order_funds",
        "buyer_receivable",
        "buyer_credit",
        "seller_payable",
        "sales",
        "seller_cost",
        "credit_adjustments",
      ],
      ledger_event: [
        "payment_received",
        "credit_spent",
        "money_credited",
        "cancellation_credit",
        "credit_adjusted",
        "cash_refunded",
        "sale",
        "seller_earning",
        "seller_earning_reversed",
        "seller_payout",
        "debt_cancelled",
        "subscription_sale",
      ],
      notification_channel: ["in_app", "email", "telegram"],
      notification_status: ["queued", "sent", "failed", "cancelled"],
      order_status: [
        "awaiting_payment",
        "available",
        "assigned",
        "delivered",
        "completed",
        "cancelled",
      ],
      pay_later_status: ["approved", "suspended", "revoked"],
      payment_status: ["pending", "verified", "mismatch", "rejected"],
      rate_status: ["proposed", "approved", "rejected", "superseded"],
      release_reason: [
        "missed_deadline",
        "seller_withdrew",
        "order_cancelled",
        "admin_action",
        "seller_suspended",
      ],
      report_kind: ["ai_report", "similarity_report", "screenshot"],
      scan_status: ["pending", "clean", "infected", "failed"],
      seller_status: ["active", "suspended"],
      upload_status: ["awaiting", "verified", "rejected", "used"],
      user_role: ["buyer", "seller", "admin"],
      verification_source: ["provider_record", "admin_manual"],
    },
  },
} as const
