// Generated from the SQL migrations. Do not edit by hand.
// Regenerate with: npx supabase@3.4.0 gen types typescript --remote --schema public > src/lib/supabase/database.types.ts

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
      claims: {
        Row: {
          buyer_id: string
          category: Database["public"]["Enums"]["claim_category"]
          description: string
          id: string
          opened_at: string
          order_id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          seller_id: string
          seller_responded_at: string | null
          seller_response: string | null
          seller_response_due_at: string
          severity: Database["public"]["Enums"]["claim_severity"]
          status: Database["public"]["Enums"]["claim_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          category: Database["public"]["Enums"]["claim_category"]
          description: string
          id?: string
          opened_at?: string
          order_id: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          seller_id: string
          seller_responded_at?: string | null
          seller_response?: string | null
          seller_response_due_at: string
          severity?: Database["public"]["Enums"]["claim_severity"]
          status?: Database["public"]["Enums"]["claim_status"]
          updated_at?: string
        }
        Update: {
          buyer_id?: string
          category?: Database["public"]["Enums"]["claim_category"]
          description?: string
          id?: string
          opened_at?: string
          order_id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          seller_id?: string
          seller_responded_at?: string | null
          seller_response?: string | null
          seller_response_due_at?: string
          severity?: Database["public"]["Enums"]["claim_severity"]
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
        ]
      }
      document_uploads: {
        Row: {
          buyer_id: string
          created_at: string
          expires_at: string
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
          requires_screenshot: boolean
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
          requires_screenshot?: boolean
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
          requires_screenshot?: boolean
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
      payment_methods: {
        Row: {
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          instructions: string
          name: string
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
          provider_transaction_id: string
          received_amount: number | null
          received_by: string | null
          received_currency: Database["public"]["Enums"]["currency_code"] | null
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
          provider_transaction_id: string
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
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
          provider_transaction_id?: string
          received_amount?: number | null
          received_by?: string | null
          received_currency?:
            | Database["public"]["Enums"]["currency_code"]
            | null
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
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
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
      reports: {
        Row: {
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["report_kind"]
          mime_type: string
          order_id: string
          original_filename: string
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
    }
    Functions: {
      admin_account_contact: {
        Args: { p_user_id: string }
        Returns: {
          email: string
          phone: string
        }[]
      }
      cancel_order: { Args: { p_order_id: string }; Returns: undefined }
      create_check_type: {
        Args: {
          p_code: string
          p_description: string
          p_name: string
          p_required_report_kinds: Database["public"]["Enums"]["report_kind"][]
        }
        Returns: string
      }
      decide_seller_rate: {
        Args: { p_approve: boolean; p_note: string; p_rate_id: string }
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
      propose_seller_rate: {
        Args: { p_rate_kes_cents: number; p_service_type_id: string }
        Returns: string
      }
      record_document_scan: {
        Args: {
          p_document_id: string
          p_status: Database["public"]["Enums"]["scan_status"]
        }
        Returns: undefined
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
      retire_buyer_price: { Args: { p_price_id: string }; Returns: undefined }
      retire_payment_method: {
        Args: { p_method_id: string }
        Returns: undefined
      }
      review_seller_application: {
        Args: { p_application_id: string; p_approve: boolean; p_note: string }
        Returns: string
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
      suspend_seller: {
        Args: { p_reason: string; p_seller_id: string }
        Returns: undefined
      }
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
      claim_severity: "standard" | "serious"
      claim_status:
        | "open"
        | "seller_responded"
        | "upheld"
        | "rejected"
        | "withdrawn"
      credit_entry_type:
        | "cancellation_credit"
        | "order_spend"
        | "admin_adjustment"
        | "cash_refund"
      currency_code: "KES" | "USDT"
      earning_status: "pending" | "held" | "payable" | "paid" | "voided"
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
      ],
      claim_severity: ["standard", "serious"],
      claim_status: [
        "open",
        "seller_responded",
        "upheld",
        "rejected",
        "withdrawn",
      ],
      credit_entry_type: [
        "cancellation_credit",
        "order_spend",
        "admin_adjustment",
        "cash_refund",
      ],
      currency_code: ["KES", "USDT"],
      earning_status: ["pending", "held", "payable", "paid", "voided"],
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
