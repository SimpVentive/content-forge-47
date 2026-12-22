export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      api_provider_rates: {
        Row: {
          cost_per_unit: number
          created_at: string
          currency: string
          id: string
          last_updated: string
          notes: string | null
          provider_name: string
          unit_description: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cost_per_unit: number
          created_at?: string
          currency?: string
          id?: string
          last_updated?: string
          notes?: string | null
          provider_name: string
          unit_description?: string | null
          updated_at?: string
        }
        Update: {
          cost_per_unit?: number
          created_at?: string
          currency?: string
          id?: string
          last_updated?: string
          notes?: string | null
          provider_name?: string
          unit_description?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      api_usage_logs: {
        Row: {
          cost: number
          course_id: string | null
          created_at: string
          id: string
          provider_name: string
          reason: string | null
          units_used: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cost: number
          course_id?: string | null
          created_at?: string
          id?: string
          provider_name: string
          reason?: string | null
          units_used: number
          user_id: string
        }
        Update: {
          cost?: number
          course_id?: string | null
          created_at?: string
          id?: string
          provider_name?: string
          reason?: string | null
          units_used?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_usage_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      asset_selection_preferences: {
        Row: {
          content_hash: string | null
          course_id: string
          course_type: string | null
          created_at: string
          id: string
          selected_asset_ids: string[] | null
          topic_keywords: string[] | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content_hash?: string | null
          course_id: string
          course_type?: string | null
          created_at?: string
          id?: string
          selected_asset_ids?: string[] | null
          topic_keywords?: string[] | null
          updated_at?: string
          user_id: string
        }
        Update: {
          content_hash?: string | null
          course_id?: string
          course_type?: string | null
          created_at?: string
          id?: string
          selected_asset_ids?: string[] | null
          topic_keywords?: string[] | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "asset_selection_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      asset_usage_log: {
        Row: {
          asset_id: string
          course_id: string
          id: string
          slide_number: number
          slide_title: string | null
          used_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          asset_id: string
          course_id: string
          id?: string
          slide_number: number
          slide_title?: string | null
          used_at?: string
          user_id: string
        }
        Update: {
          asset_id?: string
          course_id?: string
          id?: string
          slide_number?: number
          slide_title?: string | null
          used_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "asset_usage_log_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "user_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "asset_usage_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_transactions: {
        Row: {
          amount_inr: number
          created_at: string
          credits_purchased: number
          id: string
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_inr: number
          created_at?: string
          credits_purchased: number
          id?: string
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          status?: string
          user_id: string
        }
        Update: {
          amount_inr?: number
          created_at?: string
          credits_purchased?: number
          id?: string
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          created_at: string
          id: string
          status: string
          subject: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          status?: string
          subject: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          status?: string
          subject?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      course_drafts: {
        Row: {
          course_params: Json | null
          created_at: string
          id: string
          input_text: string
          output_data: NonNullable<Json>
          owner_user_id: string
          raw_outputs: NonNullable<Json>
          saved_at: string
          title: string
          workflow_clips: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          course_params?: Json | null
          created_at?: string
          id: string
          input_text?: string
          output_data?: NonNullable<Json>
          owner_user_id?: string
          raw_outputs?: NonNullable<Json>
          saved_at?: string
          title?: string
          workflow_clips?: NonNullable<Json>
        }
        Update: {
          course_params?: Json | null
          created_at?: string
          id?: string
          input_text?: string
          output_data?: NonNullable<Json>
          owner_user_id?: string
          raw_outputs?: NonNullable<Json>
          saved_at?: string
          title?: string
          workflow_clips?: NonNullable<Json>
        }
        Relationships: []
      }
      custom_trainer_clips: {
        Row: {
          audio_path: string | null
          clip_hash: string
          created_at: string
          error: string | null
          est_seconds: number | null
          heygen_video_id: string | null
          id: string
          kind: string
          owner_user_id: string
          status: string
          text_preview: string | null
          trainer_id: string
          updated_at: string
          video_path: string | null
        }
        ComputedFields: never
        Insert: {
          audio_path?: string | null
          clip_hash: string
          created_at?: string
          error?: string | null
          est_seconds?: number | null
          heygen_video_id?: string | null
          id?: string
          kind?: string
          owner_user_id: string
          status?: string
          text_preview?: string | null
          trainer_id: string
          updated_at?: string
          video_path?: string | null
        }
        Update: {
          audio_path?: string | null
          clip_hash?: string
          created_at?: string
          error?: string | null
          est_seconds?: number | null
          heygen_video_id?: string | null
          id?: string
          kind?: string
          owner_user_id?: string
          status?: string
          text_preview?: string | null
          trainer_id?: string
          updated_at?: string
          video_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_trainer_clips_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "custom_trainers"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_trainer_consents: {
        Row: {
          consent_audio_path: string | null
          consent_sentence: string
          consented_at: string
          id: string
          owner_user_id: string
          trainer_id: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          consent_audio_path?: string | null
          consent_sentence: string
          consented_at?: string
          id?: string
          owner_user_id: string
          trainer_id: string
          user_agent?: string | null
        }
        Update: {
          consent_audio_path?: string | null
          consent_sentence?: string
          consented_at?: string
          id?: string
          owner_user_id?: string
          trainer_id?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_trainer_consents_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "custom_trainers"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_trainers: {
        Row: {
          animation_mode: string
          approved_at: string | null
          base_clip_count: number
          created_at: string
          deleted_at: string | null
          id: string
          name: string
          owner_org_id: string | null
          owner_user_id: string
          photo_path: string | null
          photo_set: Json | null
          team_id: string | null
          updated_at: string
          voice_error: string | null
          voice_id: string | null
          voice_sample_path: string | null
          voice_settings: Json | null
          voice_status: string
        }
        ComputedFields: never
        Insert: {
          animation_mode?: string
          approved_at?: string | null
          base_clip_count?: number
          created_at?: string
          deleted_at?: string | null
          id?: string
          name: string
          owner_org_id?: string | null
          owner_user_id: string
          photo_path?: string | null
          photo_set?: Json | null
          team_id?: string | null
          updated_at?: string
          voice_error?: string | null
          voice_id?: string | null
          voice_sample_path?: string | null
          voice_settings?: Json | null
          voice_status?: string
        }
        Update: {
          animation_mode?: string
          approved_at?: string | null
          base_clip_count?: number
          created_at?: string
          deleted_at?: string | null
          id?: string
          name?: string
          owner_org_id?: string | null
          owner_user_id?: string
          photo_path?: string | null
          photo_set?: Json | null
          team_id?: string | null
          updated_at?: string
          voice_error?: string | null
          voice_id?: string | null
          voice_sample_path?: string | null
          voice_settings?: Json | null
          voice_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_trainers_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      module_job_claims: {
        Row: {
          claimed_at: string
          job_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          job_id: string
          token_hash: string
        }
        Update: {
          claimed_at?: string
          job_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "module_job_claims_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "module_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      module_job_events: {
        Row: {
          created_at: string
          id: number
          job_id: string
          message: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          job_id: string
          message?: string | null
          status: string
        }
        Update: {
          created_at?: string
          id?: number
          job_id?: string
          message?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "module_job_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "module_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      module_jobs: {
        Row: {
          cost_usd: number | null
          created_at: string
          error: string | null
          estimate_usd: number
          id: string
          output_path: string | null
          owner_user_id: string
          progress: string | null
          progress_at: string | null
          proof_path: string | null
          published_at: string | null
          report_path: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          script_text: string
          status: string
          team_id: string
          trainer_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          estimate_usd?: number
          id?: string
          output_path?: string | null
          owner_user_id: string
          progress?: string | null
          progress_at?: string | null
          proof_path?: string | null
          published_at?: string | null
          report_path?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          script_text: string
          status?: string
          team_id: string
          trainer_id: string
          updated_at?: string
        }
        Update: {
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          estimate_usd?: number
          id?: string
          output_path?: string | null
          owner_user_id?: string
          progress?: string | null
          progress_at?: string | null
          proof_path?: string | null
          published_at?: string | null
          report_path?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          script_text?: string
          status?: string
          team_id?: string
          trainer_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "module_jobs_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "module_jobs_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "custom_trainers"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          account_type: string
          created_at: string
          credits_total: number
          credits_used: number
          email: string
          full_name: string | null
          id: string
          organization_name: string | null
          phone: string | null
          plan: string
          role: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_type?: string
          created_at?: string
          credits_total?: number
          credits_used?: number
          email: string
          full_name?: string | null
          id: string
          organization_name?: string | null
          phone?: string | null
          plan?: string
          role?: string
          status?: string
          updated_at?: string
        }
        Update: {
          account_type?: string
          created_at?: string
          credits_total?: number
          credits_used?: number
          email?: string
          full_name?: string | null
          id?: string
          organization_name?: string | null
          phone?: string | null
          plan?: string
          role?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      provider_configs: {
        Row: {
          api_key_encrypted: string
          config_json: Json | null
          id: string
          is_active: boolean
          provider_name: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          api_key_encrypted: string
          config_json?: Json | null
          id?: string
          is_active?: boolean
          provider_name: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          api_key_encrypted?: string
          config_json?: Json | null
          id?: string
          is_active?: boolean
          provider_name?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_configs_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_purchases: {
        Row: {
          cost_inr: number
          created_at: string
          id: string
          notes: string | null
          provider_name: string
          purchase_date: string
          units_purchased: number
        }
        ComputedFields: never
        Insert: {
          cost_inr: number
          created_at?: string
          id?: string
          notes?: string | null
          provider_name: string
          purchase_date: string
          units_purchased: number
        }
        Update: {
          cost_inr?: number
          created_at?: string
          id?: string
          notes?: string | null
          provider_name?: string
          purchase_date?: string
          units_purchased?: number
        }
        Relationships: []
      }
      qa_lessons: {
        Row: {
          category: string
          created_at: string
          id: string
          last_seen_at: string
          lesson: string
          lesson_key: string
          owner_user_id: string
          section: string
          times_confirmed: number
          times_dismissed: number
          times_seen: number
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          id?: string
          last_seen_at?: string
          lesson: string
          lesson_key: string
          owner_user_id?: string
          section?: string
          times_confirmed?: number
          times_dismissed?: number
          times_seen?: number
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          last_seen_at?: string
          lesson?: string
          lesson_key?: string
          owner_user_id?: string
          section?: string
          times_confirmed?: number
          times_dismissed?: number
          times_seen?: number
        }
        Relationships: []
      }
      team_members: {
        Row: {
          created_at: string
          role: string
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          role: string
          team_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          role?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      user_assets: {
        Row: {
          created_at: string
          deleted_at: string | null
          description: string | null
          file_size_bytes: number
          filename: string
          height: number | null
          id: string
          mime_type: string
          original_filename: string
          storage_path: string
          storage_url: string
          tags: string[] | null
          updated_at: string
          user_id: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          file_size_bytes: number
          filename: string
          height?: number | null
          id?: string
          mime_type: string
          original_filename: string
          storage_path: string
          storage_url: string
          tags?: string[] | null
          updated_at?: string
          user_id: string
          width?: number | null
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          file_size_bytes?: number
          filename?: string
          height?: number | null
          id?: string
          mime_type?: string
          original_filename?: string
          storage_path?: string
          storage_url?: string
          tags?: string[] | null
          updated_at?: string
          user_id?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "user_assets_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_next_module_job: { Args: { p_token_hash: string }; Returns: string }
      is_team_member: { Args: { p_team_id: string }; Returns: boolean }
      spend_credits: {
        Args: { p_amount: number; p_reason?: string; p_user_id: string }
        Returns: number
      }
      team_role: { Args: { p_team_id: string }; Returns: string }
      trainer_has_consent: { Args: { p_trainer_id: string }; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
