export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17";
  };
  public: {
    Tables: {
      app_config: {
        Row: {
          key: string;
          updated_at: string;
          value: string;
        };
        Insert: {
          key: string;
          updated_at?: string;
          value: string;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: string;
        };
        Relationships: [];
      };
      approval_chain_stages: {
        Row: {
          approver_role: Database["public"]["Enums"]["app_role"];
          chain_id: string;
          created_at: string;
          id: string;
          stage_order: number;
          timeout_days: number | null;
        };
        Insert: {
          approver_role: Database["public"]["Enums"]["app_role"];
          chain_id: string;
          created_at?: string;
          id?: string;
          stage_order: number;
          timeout_days?: number | null;
        };
        Update: {
          approver_role?: Database["public"]["Enums"]["app_role"];
          chain_id?: string;
          created_at?: string;
          id?: string;
          stage_order?: number;
          timeout_days?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "approval_chain_stages_chain_id_fkey";
            columns: ["chain_id"];
            isOneToOne: false;
            referencedRelation: "approval_chains";
            referencedColumns: ["id"];
          },
        ];
      };
      approval_chains: {
        Row: {
          code_id: string;
          created_at: string;
          id: string;
          team_id: string | null;
          updated_at: string;
        };
        Insert: {
          code_id: string;
          created_at?: string;
          id?: string;
          team_id?: string | null;
          updated_at?: string;
        };
        Update: {
          code_id?: string;
          created_at?: string;
          id?: string;
          team_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "approval_chains_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "approval_chains_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      asset_assignments: {
        Row: {
          asset_id: string;
          assigned_by: string | null;
          assigned_on: string;
          created_at: string;
          employee_id: string;
          id: string;
          notes: string | null;
          recovered_on: string | null;
          recovered_value: number | null;
          returned_condition: string | null;
          returned_on: string | null;
        };
        Insert: {
          asset_id: string;
          assigned_by?: string | null;
          assigned_on?: string;
          created_at?: string;
          employee_id: string;
          id?: string;
          notes?: string | null;
          recovered_on?: string | null;
          recovered_value?: number | null;
          returned_condition?: string | null;
          returned_on?: string | null;
        };
        Update: {
          asset_id?: string;
          assigned_by?: string | null;
          assigned_on?: string;
          created_at?: string;
          employee_id?: string;
          id?: string;
          notes?: string | null;
          recovered_on?: string | null;
          recovered_value?: number | null;
          returned_condition?: string | null;
          returned_on?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "asset_assignments_asset_id_fkey";
            columns: ["asset_id"];
            isOneToOne: false;
            referencedRelation: "assets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "asset_assignments_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      assets: {
        Row: {
          category: string;
          created_at: string;
          id: string;
          name: string;
          notes: string | null;
          purchase_date: string | null;
          serial_number: string | null;
          status: string;
          tag: string;
          updated_at: string;
        };
        Insert: {
          category?: string;
          created_at?: string;
          id?: string;
          name: string;
          notes?: string | null;
          purchase_date?: string | null;
          serial_number?: string | null;
          status?: string;
          tag: string;
          updated_at?: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          id?: string;
          name?: string;
          notes?: string | null;
          purchase_date?: string | null;
          serial_number?: string | null;
          status?: string;
          tag?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      attendance_codes: {
        Row: {
          archived: boolean;
          color: string;
          created_at: string;
          day_weight: number | null;
          id: string;
          is_comp_off_credit_target: boolean;
          is_encashable: boolean;
          label: string;
          payroll_treatment: string;
          requires_approval: boolean;
          self_punchable: boolean;
          short_code: string;
          sort_order: number;
        };
        Insert: {
          archived?: boolean;
          color?: string;
          created_at?: string;
          day_weight?: number | null;
          id?: string;
          is_comp_off_credit_target?: boolean;
          is_encashable?: boolean;
          label: string;
          payroll_treatment?: string;
          requires_approval?: boolean;
          self_punchable?: boolean;
          short_code: string;
          sort_order?: number;
        };
        Update: {
          archived?: boolean;
          color?: string;
          created_at?: string;
          day_weight?: number | null;
          id?: string;
          is_comp_off_credit_target?: boolean;
          is_encashable?: boolean;
          label?: string;
          payroll_treatment?: string;
          requires_approval?: boolean;
          self_punchable?: boolean;
          short_code?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      attendance_entries: {
        Row: {
          approval_state: string;
          code_id: string;
          created_at: string;
          created_by: string | null;
          date: string;
          employee_id: string;
          id: string;
          leave_request_id: string | null;
          note: string | null;
          slot: string;
          updated_at: string;
        };
        Insert: {
          approval_state?: string;
          code_id: string;
          created_at?: string;
          created_by?: string | null;
          date: string;
          employee_id: string;
          id?: string;
          leave_request_id?: string | null;
          note?: string | null;
          slot?: string;
          updated_at?: string;
        };
        Update: {
          approval_state?: string;
          code_id?: string;
          created_at?: string;
          created_by?: string | null;
          date?: string;
          employee_id?: string;
          id?: string;
          leave_request_id?: string | null;
          note?: string | null;
          slot?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_entries_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_entries_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_entries_leave_request_id_fkey";
            columns: ["leave_request_id"];
            isOneToOne: false;
            referencedRelation: "leave_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_user_id: string;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: string;
          ip_address: string | null;
          metadata: Json;
          user_agent: string | null;
        };
        Insert: {
          action: string;
          actor_user_id: string;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: string;
          ip_address?: string | null;
          metadata?: Json;
          user_agent?: string | null;
        };
        Update: {
          action?: string;
          actor_user_id?: string;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: string;
          ip_address?: string | null;
          metadata?: Json;
          user_agent?: string | null;
        };
        Relationships: [];
      };
      bank_detail_changes: {
        Row: {
          bank_account_holder_name: string | null;
          bank_account_number: string | null;
          bank_ifsc: string | null;
          bank_name: string | null;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          employee_id: string;
          id: string;
          requested_at: string;
          requested_by: string;
          status: string;
        };
        Insert: {
          bank_account_holder_name?: string | null;
          bank_account_number?: string | null;
          bank_ifsc?: string | null;
          bank_name?: string | null;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          employee_id: string;
          id?: string;
          requested_at?: string;
          requested_by: string;
          status?: string;
        };
        Update: {
          bank_account_holder_name?: string | null;
          bank_account_number?: string | null;
          bank_ifsc?: string | null;
          bank_name?: string | null;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          employee_id?: string;
          id?: string;
          requested_at?: string;
          requested_by?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bank_detail_changes_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      bulk_upload_batches: {
        Row: {
          created_at: string;
          filename: string;
          id: string;
          kind: string;
          status: string;
          uploaded_by: string;
        };
        Insert: {
          created_at?: string;
          filename: string;
          id?: string;
          kind?: string;
          status?: string;
          uploaded_by: string;
        };
        Update: {
          created_at?: string;
          filename?: string;
          id?: string;
          kind?: string;
          status?: string;
          uploaded_by?: string;
        };
        Relationships: [];
      };
      bulk_upload_rows: {
        Row: {
          batch_id: string;
          committed_employee_id: string | null;
          created_at: string;
          id: string;
          raw_data: Json;
          row_number: number;
          validation_errors: string | null;
          validation_status: string;
        };
        Insert: {
          batch_id: string;
          committed_employee_id?: string | null;
          created_at?: string;
          id?: string;
          raw_data: Json;
          row_number: number;
          validation_errors?: string | null;
          validation_status: string;
        };
        Update: {
          batch_id?: string;
          committed_employee_id?: string | null;
          created_at?: string;
          id?: string;
          raw_data?: Json;
          row_number?: number;
          validation_errors?: string | null;
          validation_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bulk_upload_rows_batch_id_fkey";
            columns: ["batch_id"];
            isOneToOne: false;
            referencedRelation: "bulk_upload_batches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bulk_upload_rows_committed_employee_id_fkey";
            columns: ["committed_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      clearance_checkpoints_catalog: {
        Row: {
          created_at: string;
          department: string;
          description: string | null;
          id: string;
          sort_order: number;
          title: string;
        };
        Insert: {
          created_at?: string;
          department: string;
          description?: string | null;
          id?: string;
          sort_order?: number;
          title: string;
        };
        Update: {
          created_at?: string;
          department?: string;
          description?: string | null;
          id?: string;
          sort_order?: number;
          title?: string;
        };
        Relationships: [];
      };
      comp_off_credits: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          code_id: string;
          created_at: string;
          date: string;
          employee_id: string;
          expires_on: string | null;
          id: string;
          status: string;
          worked_minutes: number | null;
        };
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          code_id: string;
          created_at?: string;
          date: string;
          employee_id: string;
          expires_on?: string | null;
          id?: string;
          status?: string;
          worked_minutes?: number | null;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          code_id?: string;
          created_at?: string;
          date?: string;
          employee_id?: string;
          expires_on?: string | null;
          id?: string;
          status?: string;
          worked_minutes?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "comp_off_credits_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "comp_off_credits_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      company_holidays: {
        Row: {
          created_at: string;
          date: string;
          id: string;
          is_optional: boolean;
          location_id: string | null;
          name: string;
          year: number;
        };
        Insert: {
          created_at?: string;
          date: string;
          id?: string;
          is_optional?: boolean;
          location_id?: string | null;
          name: string;
          year: number;
        };
        Update: {
          created_at?: string;
          date?: string;
          id?: string;
          is_optional?: boolean;
          location_id?: string | null;
          name?: string;
          year?: number;
        };
        Relationships: [
          {
            foreignKeyName: "company_holidays_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
        ];
      };
      company_profile: {
        Row: {
          address_line1: string | null;
          address_line2: string | null;
          brand_name: string | null;
          cin: string | null;
          city: string | null;
          display_aliases: Json;
          gstin: string | null;
          id: number;
          legal_name: string;
          logo_pdf_url: string | null;
          logo_url: string | null;
          optional_holiday_quota: number;
          other_deductions_label: string;
          pan: string | null;
          payslip_disclaimer: string | null;
          payslip_title: string;
          pincode: string | null;
          show_comp_off: boolean;
          show_late_arrivals: boolean;
          signatory_designation: string | null;
          signatory_name: string | null;
          state: string | null;
          tan: string | null;
          tax_verification_cutoff_date: string | null;
          updated_at: string;
        };
        Insert: {
          address_line1?: string | null;
          address_line2?: string | null;
          brand_name?: string | null;
          cin?: string | null;
          city?: string | null;
          display_aliases?: Json;
          gstin?: string | null;
          id?: number;
          legal_name?: string;
          logo_pdf_url?: string | null;
          logo_url?: string | null;
          optional_holiday_quota?: number;
          other_deductions_label?: string;
          pan?: string | null;
          payslip_disclaimer?: string | null;
          payslip_title?: string;
          pincode?: string | null;
          show_comp_off?: boolean;
          show_late_arrivals?: boolean;
          signatory_designation?: string | null;
          signatory_name?: string | null;
          state?: string | null;
          tan?: string | null;
          tax_verification_cutoff_date?: string | null;
          updated_at?: string;
        };
        Update: {
          address_line1?: string | null;
          address_line2?: string | null;
          brand_name?: string | null;
          cin?: string | null;
          city?: string | null;
          display_aliases?: Json;
          gstin?: string | null;
          id?: number;
          legal_name?: string;
          logo_pdf_url?: string | null;
          logo_url?: string | null;
          optional_holiday_quota?: number;
          other_deductions_label?: string;
          pan?: string | null;
          payslip_disclaimer?: string | null;
          payslip_title?: string;
          pincode?: string | null;
          show_comp_off?: boolean;
          show_late_arrivals?: boolean;
          signatory_designation?: string | null;
          signatory_name?: string | null;
          state?: string | null;
          tan?: string | null;
          tax_verification_cutoff_date?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      cron_job_runs: {
        Row: {
          completed_at: string | null;
          created_at: string;
          error_message: string | null;
          id: string;
          items_processed: number | null;
          job_name: string;
          started_at: string;
          status: string;
        };
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          items_processed?: number | null;
          job_name: string;
          started_at?: string;
          status?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          items_processed?: number | null;
          job_name?: string;
          started_at?: string;
          status?: string;
        };
        Relationships: [];
      };
      cron_secrets: {
        Row: {
          created_at: string;
          name: string;
          token: string;
        };
        Insert: {
          created_at?: string;
          name: string;
          token?: string;
        };
        Update: {
          created_at?: string;
          name?: string;
          token?: string;
        };
        Relationships: [];
      };
      data_requests: {
        Row: {
          closed_at: string | null;
          created_at: string;
          created_by: string;
          details: string;
          due_on: string;
          employee_id: string | null;
          id: string;
          outcome: string | null;
          received_on: string;
          request_type: string;
          requester_contact: string | null;
          requester_name: string;
          status: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          closed_at?: string | null;
          created_at?: string;
          created_by: string;
          details?: string;
          due_on: string;
          employee_id?: string | null;
          id?: string;
          outcome?: string | null;
          received_on: string;
          request_type: string;
          requester_contact?: string | null;
          requester_name: string;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          closed_at?: string | null;
          created_at?: string;
          created_by?: string;
          details?: string;
          due_on?: string;
          employee_id?: string | null;
          id?: string;
          outcome?: string | null;
          received_on?: string;
          request_type?: string;
          requester_contact?: string | null;
          requester_name?: string;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "data_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      document_expiry_notices: {
        Row: {
          document_id: string;
          expires_on: string;
          sent_at: string;
          window_days: number;
        };
        Insert: {
          document_id: string;
          expires_on: string;
          sent_at?: string;
          window_days: number;
        };
        Update: {
          document_id?: string;
          expires_on?: string;
          sent_at?: string;
          window_days?: number;
        };
        Relationships: [
          {
            foreignKeyName: "document_expiry_notices_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "employee_documents";
            referencedColumns: ["id"];
          },
        ];
      };
      document_types: {
        Row: {
          active: boolean;
          created_at: string;
          id: string;
          key: string;
          label: string;
          requires_expiry: boolean;
          sort_order: number;
        };
        Insert: {
          active?: boolean;
          created_at?: string;
          id?: string;
          key: string;
          label: string;
          requires_expiry?: boolean;
          sort_order?: number;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          id?: string;
          key?: string;
          label?: string;
          requires_expiry?: boolean;
          sort_order?: number;
        };
        Relationships: [];
      };
      employee_documents: {
        Row: {
          archive_reason: string | null;
          archived_at: string | null;
          archived_by: string | null;
          content_type: string;
          created_at: string;
          employee_id: string;
          expires_on: string | null;
          file_name: string;
          id: string;
          issued_on: string | null;
          replaces_document_id: string | null;
          size_bytes: number;
          storage_path: string;
          title: string;
          type_id: string;
          uploaded_by: string | null;
        };
        Insert: {
          archive_reason?: string | null;
          archived_at?: string | null;
          archived_by?: string | null;
          content_type: string;
          created_at?: string;
          employee_id: string;
          expires_on?: string | null;
          file_name: string;
          id?: string;
          issued_on?: string | null;
          replaces_document_id?: string | null;
          size_bytes: number;
          storage_path: string;
          title: string;
          type_id: string;
          uploaded_by?: string | null;
        };
        Update: {
          archive_reason?: string | null;
          archived_at?: string | null;
          archived_by?: string | null;
          content_type?: string;
          created_at?: string;
          employee_id?: string;
          expires_on?: string | null;
          file_name?: string;
          id?: string;
          issued_on?: string | null;
          replaces_document_id?: string | null;
          size_bytes?: number;
          storage_path?: string;
          title?: string;
          type_id?: string;
          uploaded_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "employee_documents_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employee_documents_replaces_document_id_fkey";
            columns: ["replaces_document_id"];
            isOneToOne: false;
            referencedRelation: "employee_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employee_documents_type_id_fkey";
            columns: ["type_id"];
            isOneToOne: false;
            referencedRelation: "document_types";
            referencedColumns: ["id"];
          },
        ];
      };
      employee_previous_employer_income: {
        Row: {
          created_at: string;
          employee_id: string;
          employer_name: string | null;
          financial_year: string;
          id: string;
          previous_gross: number;
          previous_tds: number;
          updated_at: string;
          updated_by: string;
        };
        Insert: {
          created_at?: string;
          employee_id: string;
          employer_name?: string | null;
          financial_year: string;
          id?: string;
          previous_gross?: number;
          previous_tds?: number;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          created_at?: string;
          employee_id?: string;
          employer_name?: string | null;
          financial_year?: string;
          id?: string;
          previous_gross?: number;
          previous_tds?: number;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "employee_previous_employer_income_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      employee_salary_history: {
        Row: {
          base_salary: number;
          created_at: string;
          effective_from: string;
          effective_to: string | null;
          employee_id: string;
          id: string;
          reason: string;
          revised_by: string | null;
        };
        Insert: {
          base_salary: number;
          created_at?: string;
          effective_from: string;
          effective_to?: string | null;
          employee_id: string;
          id?: string;
          reason?: string;
          revised_by?: string | null;
        };
        Update: {
          base_salary?: number;
          created_at?: string;
          effective_from?: string;
          effective_to?: string | null;
          employee_id?: string;
          id?: string;
          reason?: string;
          revised_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "employee_salary_history_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employee_salary_history_revised_by_fkey";
            columns: ["revised_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      employee_tax_declarations: {
        Row: {
          annual_rent_paid: number;
          annual_rent_paid_verified: number | null;
          created_at: string;
          employee_id: string;
          financial_year: string;
          id: string;
          landlord_pan: string | null;
          metro_city: boolean;
          other_exemptions: number;
          other_exemptions_verified: number | null;
          proof_documents: Json | null;
          regime: string;
          section_24b: number;
          section_24b_verified: number | null;
          section_80c: number;
          section_80c_verified: number | null;
          section_80ccd_1b: number;
          section_80ccd_1b_verified: number | null;
          section_80d: number;
          section_80d_verified: number | null;
          section_80e: number;
          section_80e_verified: number | null;
          section_80g: number;
          section_80g_verified: number | null;
          section_80tta: number;
          section_80tta_verified: number | null;
          status: string;
          updated_at: string;
          verification_status: string | null;
          verified_at: string | null;
          verified_by: string | null;
        };
        Insert: {
          annual_rent_paid?: number;
          annual_rent_paid_verified?: number | null;
          created_at?: string;
          employee_id: string;
          financial_year: string;
          id?: string;
          landlord_pan?: string | null;
          metro_city?: boolean;
          other_exemptions?: number;
          other_exemptions_verified?: number | null;
          proof_documents?: Json | null;
          regime?: string;
          section_24b?: number;
          section_24b_verified?: number | null;
          section_80c?: number;
          section_80c_verified?: number | null;
          section_80ccd_1b?: number;
          section_80ccd_1b_verified?: number | null;
          section_80d?: number;
          section_80d_verified?: number | null;
          section_80e?: number;
          section_80e_verified?: number | null;
          section_80g?: number;
          section_80g_verified?: number | null;
          section_80tta?: number;
          section_80tta_verified?: number | null;
          status?: string;
          updated_at?: string;
          verification_status?: string | null;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          annual_rent_paid?: number;
          annual_rent_paid_verified?: number | null;
          created_at?: string;
          employee_id?: string;
          financial_year?: string;
          id?: string;
          landlord_pan?: string | null;
          metro_city?: boolean;
          other_exemptions?: number;
          other_exemptions_verified?: number | null;
          proof_documents?: Json | null;
          regime?: string;
          section_24b?: number;
          section_24b_verified?: number | null;
          section_80c?: number;
          section_80c_verified?: number | null;
          section_80ccd_1b?: number;
          section_80ccd_1b_verified?: number | null;
          section_80d?: number;
          section_80d_verified?: number | null;
          section_80e?: number;
          section_80e_verified?: number | null;
          section_80g?: number;
          section_80g_verified?: number | null;
          section_80tta?: number;
          section_80tta_verified?: number | null;
          status?: string;
          updated_at?: string;
          verification_status?: string | null;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "employee_tax_declarations_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employee_tax_declarations_verified_by_fkey";
            columns: ["verified_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      employees: {
        Row: {
          active: boolean;
          alumni_access_until: string | null;
          bank_account_holder_name: string | null;
          bank_account_number: string | null;
          bank_ifsc: string | null;
          bank_name: string | null;
          base_salary: number | null;
          classification: string;
          created_at: string;
          current_address: string | null;
          deleted_at: string | null;
          dob: string | null;
          email: string;
          emergency_contact_name: string | null;
          emergency_contact_phone: string | null;
          employee_code: string | null;
          esi_number: string | null;
          exit_date: string | null;
          exit_reason: string | null;
          first_login_at: string | null;
          gender: string | null;
          hr_contact_id: string | null;
          id: string;
          is_archived: boolean;
          is_esi_eligible: boolean;
          is_pf_eligible: boolean;
          join_date: string;
          last_working_day: string | null;
          location_id: string;
          monthly_tds: number;
          name: string;
          notice_period_days: number | null;
          offboarding_status: string;
          pan: string | null;
          pay_frequency: string;
          permanent_address: string | null;
          pf_capped: boolean;
          phone_number: string | null;
          probation_confirmed_on: string | null;
          probation_end_date: string | null;
          probation_status: string;
          rehired_at: string | null;
          reporting_manager_id: string | null;
          resignation_date: string | null;
          service_start_date: string | null;
          shift_end_time: string | null;
          shift_start_time: string | null;
          skip_level_manager_id: string | null;
          status: string;
          tax_regime: string;
          tax_regime_declared_at: string | null;
          team_id: string | null;
          uan: string | null;
          user_id: string | null;
        };
        Insert: {
          active?: boolean;
          alumni_access_until?: string | null;
          bank_account_holder_name?: string | null;
          bank_account_number?: string | null;
          bank_ifsc?: string | null;
          bank_name?: string | null;
          base_salary?: number | null;
          classification?: string;
          created_at?: string;
          current_address?: string | null;
          deleted_at?: string | null;
          dob?: string | null;
          email: string;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          employee_code?: string | null;
          esi_number?: string | null;
          exit_date?: string | null;
          exit_reason?: string | null;
          first_login_at?: string | null;
          gender?: string | null;
          hr_contact_id?: string | null;
          id?: string;
          is_archived?: boolean;
          is_esi_eligible?: boolean;
          is_pf_eligible?: boolean;
          join_date?: string;
          last_working_day?: string | null;
          location_id?: string;
          monthly_tds?: number;
          name: string;
          notice_period_days?: number | null;
          offboarding_status?: string;
          pan?: string | null;
          pay_frequency?: string;
          permanent_address?: string | null;
          pf_capped?: boolean;
          phone_number?: string | null;
          probation_confirmed_on?: string | null;
          probation_end_date?: string | null;
          probation_status?: string;
          rehired_at?: string | null;
          reporting_manager_id?: string | null;
          resignation_date?: string | null;
          service_start_date?: string | null;
          shift_end_time?: string | null;
          shift_start_time?: string | null;
          skip_level_manager_id?: string | null;
          status?: string;
          tax_regime?: string;
          tax_regime_declared_at?: string | null;
          team_id?: string | null;
          uan?: string | null;
          user_id?: string | null;
        };
        Update: {
          active?: boolean;
          alumni_access_until?: string | null;
          bank_account_holder_name?: string | null;
          bank_account_number?: string | null;
          bank_ifsc?: string | null;
          bank_name?: string | null;
          base_salary?: number | null;
          classification?: string;
          created_at?: string;
          current_address?: string | null;
          deleted_at?: string | null;
          dob?: string | null;
          email?: string;
          emergency_contact_name?: string | null;
          emergency_contact_phone?: string | null;
          employee_code?: string | null;
          esi_number?: string | null;
          exit_date?: string | null;
          exit_reason?: string | null;
          first_login_at?: string | null;
          gender?: string | null;
          hr_contact_id?: string | null;
          id?: string;
          is_archived?: boolean;
          is_esi_eligible?: boolean;
          is_pf_eligible?: boolean;
          join_date?: string;
          last_working_day?: string | null;
          location_id?: string;
          monthly_tds?: number;
          name?: string;
          notice_period_days?: number | null;
          offboarding_status?: string;
          pan?: string | null;
          pay_frequency?: string;
          permanent_address?: string | null;
          pf_capped?: boolean;
          phone_number?: string | null;
          probation_confirmed_on?: string | null;
          probation_end_date?: string | null;
          probation_status?: string;
          rehired_at?: string | null;
          reporting_manager_id?: string | null;
          resignation_date?: string | null;
          service_start_date?: string | null;
          shift_end_time?: string | null;
          shift_start_time?: string | null;
          skip_level_manager_id?: string | null;
          status?: string;
          tax_regime?: string;
          tax_regime_declared_at?: string | null;
          team_id?: string | null;
          uan?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "employees_hr_contact_id_fkey";
            columns: ["hr_contact_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_location_id_fkey";
            columns: ["location_id"];
            isOneToOne: false;
            referencedRelation: "locations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_reporting_manager_id_fkey";
            columns: ["reporting_manager_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_skip_level_manager_id_fkey";
            columns: ["skip_level_manager_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      fnf_clearances: {
        Row: {
          asset_assignment_id: string | null;
          checkpoint_name: string;
          cleared_by: string | null;
          department: string;
          id: string;
          notes: string | null;
          recovery_amount: number;
          settlement_id: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          asset_assignment_id?: string | null;
          checkpoint_name: string;
          cleared_by?: string | null;
          department: string;
          id?: string;
          notes?: string | null;
          recovery_amount?: number;
          settlement_id: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          asset_assignment_id?: string | null;
          checkpoint_name?: string;
          cleared_by?: string | null;
          department?: string;
          id?: string;
          notes?: string | null;
          recovery_amount?: number;
          settlement_id?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fnf_clearances_asset_assignment_id_fkey";
            columns: ["asset_assignment_id"];
            isOneToOne: false;
            referencedRelation: "asset_assignments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fnf_clearances_cleared_by_fkey";
            columns: ["cleared_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fnf_clearances_settlement_id_fkey";
            columns: ["settlement_id"];
            isOneToOne: false;
            referencedRelation: "fnf_settlements";
            referencedColumns: ["id"];
          },
        ];
      };
      fnf_settings: {
        Row: {
          alumni_portal_days: number;
          default_notice_days: number;
          encashment_divisor: string;
          encashment_wage_basis: string;
          gratuity_days_multiplier: number;
          gratuity_min_years: number;
          gratuity_month_divisor: number;
          gratuity_statutory_cap: number;
          id: number;
          notice_divisor: string | null;
          updated_at: string;
        };
        Insert: {
          alumni_portal_days?: number;
          default_notice_days?: number;
          encashment_divisor?: string;
          encashment_wage_basis?: string;
          gratuity_days_multiplier?: number;
          gratuity_min_years?: number;
          gratuity_month_divisor?: number;
          gratuity_statutory_cap?: number;
          id?: number;
          notice_divisor?: string | null;
          updated_at?: string;
        };
        Update: {
          alumni_portal_days?: number;
          default_notice_days?: number;
          encashment_divisor?: string;
          encashment_wage_basis?: string;
          gratuity_days_multiplier?: number;
          gratuity_min_years?: number;
          gratuity_month_divisor?: number;
          gratuity_statutory_cap?: number;
          id?: number;
          notice_divisor?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      fnf_settlements: {
        Row: {
          approved_by: string | null;
          asset_recovery_amount: number;
          confirmed_by_user_id: string | null;
          created_at: string;
          employee_id: string;
          encashed_days: number;
          exit_cause: string | null;
          exit_reason: string | null;
          final_dues_deadline: string | null;
          gratuity_amount: number;
          gratuity_waived: boolean;
          gratuity_waiver_reason: string | null;
          gratuity_years: number;
          gross_settlement: number;
          id: string;
          last_working_day: string;
          leave_encashment_amount: number;
          net_settlement: number;
          nominee_name: string | null;
          nominee_relationship: string | null;
          notes: string | null;
          notice_buyout_approved_amount: number | null;
          notice_buyout_approved_at: string | null;
          notice_buyout_approved_by: string | null;
          notice_buyout_reason: string | null;
          notice_recovery_amount: number;
          notice_required_days: number;
          notice_served_days: number;
          notice_shortfall_days: number;
          notice_waived: boolean;
          notice_waiver_reason: string | null;
          owner_confirm_reason: string | null;
          prepared_by_user_id: string | null;
          prorated_payable_days: number;
          prorated_salary_amount: number;
          recovery_demand_amount: number;
          resignation_date: string;
          settled_at: string | null;
          settlement_tds: number;
          status: string;
          updated_at: string;
        };
        Insert: {
          approved_by?: string | null;
          asset_recovery_amount?: number;
          confirmed_by_user_id?: string | null;
          created_at?: string;
          employee_id: string;
          encashed_days?: number;
          exit_cause?: string | null;
          exit_reason?: string | null;
          final_dues_deadline?: string | null;
          gratuity_amount?: number;
          gratuity_waived?: boolean;
          gratuity_waiver_reason?: string | null;
          gratuity_years?: number;
          gross_settlement?: number;
          id?: string;
          last_working_day: string;
          leave_encashment_amount?: number;
          net_settlement?: number;
          nominee_name?: string | null;
          nominee_relationship?: string | null;
          notes?: string | null;
          notice_buyout_approved_amount?: number | null;
          notice_buyout_approved_at?: string | null;
          notice_buyout_approved_by?: string | null;
          notice_buyout_reason?: string | null;
          notice_recovery_amount?: number;
          notice_required_days?: number;
          notice_served_days?: number;
          notice_shortfall_days?: number;
          notice_waived?: boolean;
          notice_waiver_reason?: string | null;
          owner_confirm_reason?: string | null;
          prepared_by_user_id?: string | null;
          prorated_payable_days?: number;
          prorated_salary_amount?: number;
          recovery_demand_amount?: number;
          resignation_date: string;
          settled_at?: string | null;
          settlement_tds?: number;
          status?: string;
          updated_at?: string;
        };
        Update: {
          approved_by?: string | null;
          asset_recovery_amount?: number;
          confirmed_by_user_id?: string | null;
          created_at?: string;
          employee_id?: string;
          encashed_days?: number;
          exit_cause?: string | null;
          exit_reason?: string | null;
          final_dues_deadline?: string | null;
          gratuity_amount?: number;
          gratuity_waived?: boolean;
          gratuity_waiver_reason?: string | null;
          gratuity_years?: number;
          gross_settlement?: number;
          id?: string;
          last_working_day?: string;
          leave_encashment_amount?: number;
          net_settlement?: number;
          nominee_name?: string | null;
          nominee_relationship?: string | null;
          notes?: string | null;
          notice_buyout_approved_amount?: number | null;
          notice_buyout_approved_at?: string | null;
          notice_buyout_approved_by?: string | null;
          notice_buyout_reason?: string | null;
          notice_recovery_amount?: number;
          notice_required_days?: number;
          notice_served_days?: number;
          notice_shortfall_days?: number;
          notice_waived?: boolean;
          notice_waiver_reason?: string | null;
          owner_confirm_reason?: string | null;
          prepared_by_user_id?: string | null;
          prorated_payable_days?: number;
          prorated_salary_amount?: number;
          recovery_demand_amount?: number;
          resignation_date?: string;
          settled_at?: string | null;
          settlement_tds?: number;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fnf_settlements_approved_by_fkey";
            columns: ["approved_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fnf_settlements_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      issued_letters: {
        Row: {
          document_id: string | null;
          employee_id: string;
          id: string;
          issued_at: string;
          issued_by: string | null;
          letter_number: string;
          salary_included: boolean;
          template_key: string;
          variables: Json;
        };
        Insert: {
          document_id?: string | null;
          employee_id: string;
          id?: string;
          issued_at?: string;
          issued_by?: string | null;
          letter_number: string;
          salary_included?: boolean;
          template_key: string;
          variables?: Json;
        };
        Update: {
          document_id?: string | null;
          employee_id?: string;
          id?: string;
          issued_at?: string;
          issued_by?: string | null;
          letter_number?: string;
          salary_included?: boolean;
          template_key?: string;
          variables?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "issued_letters_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "employee_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issued_letters_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issued_letters_template_key_fkey";
            columns: ["template_key"];
            isOneToOne: false;
            referencedRelation: "letter_templates";
            referencedColumns: ["key"];
          },
        ];
      };
      leave_accrual_log: {
        Row: {
          amount: number;
          code_id: string;
          created_at: string;
          employee_id: string;
          id: string;
          month: number;
          year: number;
        };
        Insert: {
          amount: number;
          code_id: string;
          created_at?: string;
          employee_id: string;
          id?: string;
          month: number;
          year: number;
        };
        Update: {
          amount?: number;
          code_id?: string;
          created_at?: string;
          employee_id?: string;
          id?: string;
          month?: number;
          year?: number;
        };
        Relationships: [
          {
            foreignKeyName: "leave_accrual_log_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_accrual_log_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      leave_balances: {
        Row: {
          accrued_days: number;
          carried_forward_days: number;
          code_id: string;
          created_at: string;
          employee_id: string;
          id: string;
          updated_at: string;
          used_days: number;
          year: number;
        };
        Insert: {
          accrued_days?: number;
          carried_forward_days?: number;
          code_id: string;
          created_at?: string;
          employee_id: string;
          id?: string;
          updated_at?: string;
          used_days?: number;
          year: number;
        };
        Update: {
          accrued_days?: number;
          carried_forward_days?: number;
          code_id?: string;
          created_at?: string;
          employee_id?: string;
          id?: string;
          updated_at?: string;
          used_days?: number;
          year?: number;
        };
        Relationships: [
          {
            foreignKeyName: "leave_balances_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_balances_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      leave_request_events: {
        Row: {
          action: string;
          actor_employee_id: string | null;
          actor_role: Database["public"]["Enums"]["app_role"] | null;
          comment: string | null;
          created_at: string;
          id: string;
          request_id: string;
          stage_order: number | null;
        };
        Insert: {
          action: string;
          actor_employee_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          comment?: string | null;
          created_at?: string;
          id?: string;
          request_id: string;
          stage_order?: number | null;
        };
        Update: {
          action?: string;
          actor_employee_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          comment?: string | null;
          created_at?: string;
          id?: string;
          request_id?: string;
          stage_order?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "leave_request_events_actor_employee_id_fkey";
            columns: ["actor_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_request_events_request_id_fkey";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "leave_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      leave_requests: {
        Row: {
          cancellation_requested_at: string | null;
          cancellation_requested_by: string | null;
          chain_id: string | null;
          code_id: string;
          created_at: string;
          current_stage: number;
          date: string;
          employee_id: string;
          id: string;
          note: string | null;
          request_kind: string;
          slot: string;
          stage_entered_at: string;
          status: string;
          updated_at: string;
          visible_status: string;
        };
        Insert: {
          cancellation_requested_at?: string | null;
          cancellation_requested_by?: string | null;
          chain_id?: string | null;
          code_id: string;
          created_at?: string;
          current_stage?: number;
          date: string;
          employee_id: string;
          id?: string;
          note?: string | null;
          request_kind?: string;
          slot?: string;
          stage_entered_at?: string;
          status?: string;
          updated_at?: string;
          visible_status?: string;
        };
        Update: {
          cancellation_requested_at?: string | null;
          cancellation_requested_by?: string | null;
          chain_id?: string | null;
          code_id?: string;
          created_at?: string;
          current_stage?: number;
          date?: string;
          employee_id?: string;
          id?: string;
          note?: string | null;
          request_kind?: string;
          slot?: string;
          stage_entered_at?: string;
          status?: string;
          updated_at?: string;
          visible_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "leave_requests_cancellation_requested_by_fkey";
            columns: ["cancellation_requested_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_requests_chain_id_fkey";
            columns: ["chain_id"];
            isOneToOne: false;
            referencedRelation: "approval_chains";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_requests_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      leave_rules: {
        Row: {
          annual_quota: number | null;
          code_id: string;
          created_at: string;
          id: string;
          max_carry_forward: number;
          monthly_allowance: number;
          policy_warning_threshold: number | null;
          requires_balance_check: boolean;
          sandwich_rule_enabled: boolean;
          team_id: string | null;
          updated_at: string;
        };
        Insert: {
          annual_quota?: number | null;
          code_id: string;
          created_at?: string;
          id?: string;
          max_carry_forward?: number;
          monthly_allowance?: number;
          policy_warning_threshold?: number | null;
          requires_balance_check?: boolean;
          sandwich_rule_enabled?: boolean;
          team_id?: string | null;
          updated_at?: string;
        };
        Update: {
          annual_quota?: number | null;
          code_id?: string;
          created_at?: string;
          id?: string;
          max_carry_forward?: number;
          monthly_allowance?: number;
          policy_warning_threshold?: number | null;
          requires_balance_check?: boolean;
          sandwich_rule_enabled?: boolean;
          team_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "leave_rules_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "attendance_codes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_rules_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      letter_counters: {
        Row: {
          last_number: number;
          letter_type: string;
          year: number;
        };
        Insert: {
          last_number?: number;
          letter_type: string;
          year: number;
        };
        Update: {
          last_number?: number;
          letter_type?: string;
          year?: number;
        };
        Relationships: [];
      };
      letter_templates: {
        Row: {
          body: string;
          enabled: boolean;
          key: string;
          label: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          body: string;
          enabled?: boolean;
          key: string;
          label: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          body?: string;
          enabled?: boolean;
          key?: string;
          label?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      locations: {
        Row: {
          active: boolean;
          city: string;
          code: string;
          created_at: string;
          id: string;
          name: string;
          state: string;
          updated_at: string;
        };
        Insert: {
          active?: boolean;
          city?: string;
          code: string;
          created_at?: string;
          id?: string;
          name: string;
          state?: string;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          city?: string;
          code?: string;
          created_at?: string;
          id?: string;
          name?: string;
          state?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      manager_teams: {
        Row: {
          id: string;
          manager_employee_id: string;
          team_id: string;
        };
        Insert: {
          id?: string;
          manager_employee_id: string;
          team_id: string;
        };
        Update: {
          id?: string;
          manager_employee_id?: string;
          team_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "manager_teams_manager_employee_id_fkey";
            columns: ["manager_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "manager_teams_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      mfa_backup_codes: {
        Row: {
          code_hash: string;
          created_at: string;
          id: string;
          used_at: string | null;
          user_id: string;
        };
        Insert: {
          code_hash: string;
          created_at?: string;
          id?: string;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          code_hash?: string;
          created_at?: string;
          id?: string;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      mfa_recovery_events: {
        Row: {
          actor_user_id: string | null;
          created_at: string;
          event: string;
          id: string;
          metadata: Json;
          user_id: string;
        };
        Insert: {
          actor_user_id?: string | null;
          created_at?: string;
          event: string;
          id?: string;
          metadata?: Json;
          user_id: string;
        };
        Update: {
          actor_user_id?: string | null;
          created_at?: string;
          event?: string;
          id?: string;
          metadata?: Json;
          user_id?: string;
        };
        Relationships: [];
      };
      notification_emails_sent: {
        Row: {
          employee_id: string;
          error: string | null;
          id: string;
          sent_at: string;
          sent_by: string;
          status: string;
          subject: string;
          template: string;
        };
        Insert: {
          employee_id: string;
          error?: string | null;
          id?: string;
          sent_at?: string;
          sent_by: string;
          status?: string;
          subject: string;
          template: string;
        };
        Update: {
          employee_id?: string;
          error?: string | null;
          id?: string;
          sent_at?: string;
          sent_by?: string;
          status?: string;
          subject?: string;
          template?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_emails_sent_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_templates: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          subject: string;
          template_type: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          id?: string;
          subject: string;
          template_type?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          subject?: string;
          template_type?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          created_at: string;
          id: string;
          message: string;
          read_at: string | null;
          related_entity_id: string | null;
          related_entity_type: string | null;
          type: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          message: string;
          read_at?: string | null;
          related_entity_id?: string | null;
          related_entity_type?: string | null;
          type: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          message?: string;
          read_at?: string | null;
          related_entity_id?: string | null;
          related_entity_type?: string | null;
          type?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      onboarding_settings: {
        Row: {
          id: boolean;
          probation_months: number;
          review_reminder_days: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          id?: boolean;
          probation_months?: number;
          review_reminder_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          id?: boolean;
          probation_months?: number;
          review_reminder_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      onboarding_task_reminders: {
        Row: {
          reminded_on: string;
          sent_at: string;
          task_id: string;
        };
        Insert: {
          reminded_on: string;
          sent_at?: string;
          task_id: string;
        };
        Update: {
          reminded_on?: string;
          sent_at?: string;
          task_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_task_reminders_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "onboarding_tasks";
            referencedColumns: ["id"];
          },
        ];
      };
      onboarding_task_templates: {
        Row: {
          active: boolean;
          category: string;
          created_at: string;
          description: string | null;
          due_offset_days: number;
          id: string;
          key: string;
          owner: string;
          required: boolean;
          sort_order: number;
          title: string;
        };
        Insert: {
          active?: boolean;
          category: string;
          created_at?: string;
          description?: string | null;
          due_offset_days?: number;
          id?: string;
          key: string;
          owner: string;
          required?: boolean;
          sort_order?: number;
          title: string;
        };
        Update: {
          active?: boolean;
          category?: string;
          created_at?: string;
          description?: string | null;
          due_offset_days?: number;
          id?: string;
          key?: string;
          owner?: string;
          required?: boolean;
          sort_order?: number;
          title?: string;
        };
        Relationships: [];
      };
      onboarding_tasks: {
        Row: {
          category: string;
          completed_at: string | null;
          completed_by: string | null;
          created_at: string;
          due_on: string;
          employee_id: string;
          id: string;
          note: string | null;
          owner: string;
          required: boolean;
          status: string;
          template_key: string;
          title: string;
        };
        Insert: {
          category?: string;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          due_on: string;
          employee_id: string;
          id?: string;
          note?: string | null;
          owner: string;
          required?: boolean;
          status?: string;
          template_key: string;
          title: string;
        };
        Update: {
          category?: string;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          due_on?: string;
          employee_id?: string;
          id?: string;
          note?: string | null;
          owner?: string;
          required?: boolean;
          status?: string;
          template_key?: string;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_tasks_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      overtime_requests: {
        Row: {
          approved_hours: number | null;
          created_at: string;
          decided_at: string | null;
          decided_by_user_id: string | null;
          decision_comment: string | null;
          employee_id: string;
          hours: number;
          id: string;
          status: string;
          updated_at: string;
          work_date: string;
          worked_minutes: number;
        };
        Insert: {
          approved_hours?: number | null;
          created_at?: string;
          decided_at?: string | null;
          decided_by_user_id?: string | null;
          decision_comment?: string | null;
          employee_id: string;
          hours: number;
          id?: string;
          status?: string;
          updated_at?: string;
          work_date: string;
          worked_minutes?: number;
        };
        Update: {
          approved_hours?: number | null;
          created_at?: string;
          decided_at?: string | null;
          decided_by_user_id?: string | null;
          decision_comment?: string | null;
          employee_id?: string;
          hours?: number;
          id?: string;
          status?: string;
          updated_at?: string;
          work_date?: string;
          worked_minutes?: number;
        };
        Relationships: [
          {
            foreignKeyName: "overtime_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_batches: {
        Row: {
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          created_at: string;
          created_by: string;
          employee_count: number;
          id: string;
          payroll_run_id: string;
          status: string;
          total_amount: number;
        };
        Insert: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          created_at?: string;
          created_by: string;
          employee_count: number;
          id?: string;
          payroll_run_id: string;
          status?: string;
          total_amount: number;
        };
        Update: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          created_at?: string;
          created_by?: string;
          employee_count?: number;
          id?: string;
          payroll_run_id?: string;
          status?: string;
          total_amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: "payment_batches_payroll_run_id_fkey";
            columns: ["payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      payroll_one_time_lines: {
        Row: {
          amount: number;
          claimed_at: string | null;
          created_at: string;
          created_by: string;
          direction: string;
          employee_id: string;
          id: string;
          kind: string;
          payroll_run_id: string | null;
          reason: string;
          source_run_id: string | null;
        };
        Insert: {
          amount: number;
          claimed_at?: string | null;
          created_at?: string;
          created_by: string;
          direction: string;
          employee_id: string;
          id?: string;
          kind: string;
          payroll_run_id?: string | null;
          reason: string;
          source_run_id?: string | null;
        };
        Update: {
          amount?: number;
          claimed_at?: string | null;
          created_at?: string;
          created_by?: string;
          direction?: string;
          employee_id?: string;
          id?: string;
          kind?: string;
          payroll_run_id?: string | null;
          reason?: string;
          source_run_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payroll_one_time_lines_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_one_time_lines_payroll_run_id_fkey";
            columns: ["payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_one_time_lines_source_run_id_fkey";
            columns: ["source_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      payroll_owners: {
        Row: {
          created_at: string;
          reason: string;
          set_by_user_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          reason: string;
          set_by_user_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          reason?: string;
          set_by_user_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      payroll_run_overrides: {
        Row: {
          created_at: string;
          employee_id: string | null;
          id: string;
          kind: string;
          leave_request_id: string | null;
          note: string | null;
          overridden_by: string | null;
          payroll_run_id: string;
        };
        Insert: {
          created_at?: string;
          employee_id?: string | null;
          id?: string;
          kind?: string;
          leave_request_id?: string | null;
          note?: string | null;
          overridden_by?: string | null;
          payroll_run_id: string;
        };
        Update: {
          created_at?: string;
          employee_id?: string | null;
          id?: string;
          kind?: string;
          leave_request_id?: string | null;
          note?: string | null;
          overridden_by?: string | null;
          payroll_run_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payroll_run_overrides_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_run_overrides_leave_request_id_fkey";
            columns: ["leave_request_id"];
            isOneToOne: false;
            referencedRelation: "leave_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_run_overrides_overridden_by_fkey";
            columns: ["overridden_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_run_overrides_payroll_run_id_fkey";
            columns: ["payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      payroll_runs: {
        Row: {
          calculated_at: string | null;
          confirmed_by_user_id: string | null;
          created_at: string;
          created_by: string | null;
          finalized_at: string | null;
          id: string;
          input_hash: string | null;
          items_requiring_attention: Json;
          needs_recalc: boolean;
          period_end: string;
          period_start: string;
          prepared_by_user_id: string | null;
          published_at: string | null;
          rule_snapshot: Json;
          status: string;
          team_id: string | null;
        };
        Insert: {
          calculated_at?: string | null;
          confirmed_by_user_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          finalized_at?: string | null;
          id?: string;
          input_hash?: string | null;
          items_requiring_attention?: Json;
          needs_recalc?: boolean;
          period_end: string;
          period_start: string;
          prepared_by_user_id?: string | null;
          published_at?: string | null;
          rule_snapshot?: Json;
          status?: string;
          team_id?: string | null;
        };
        Update: {
          calculated_at?: string | null;
          confirmed_by_user_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          finalized_at?: string | null;
          id?: string;
          input_hash?: string | null;
          items_requiring_attention?: Json;
          needs_recalc?: boolean;
          period_end?: string;
          period_start?: string;
          prepared_by_user_id?: string | null;
          published_at?: string | null;
          rule_snapshot?: Json;
          status?: string;
          team_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payroll_runs_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_runs_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      payroll_ytd_accumulators: {
        Row: {
          created_at: string;
          employee_id: string;
          financial_year: string;
          id: string;
          last_payroll_run_id: string | null;
          months_processed: number;
          updated_at: string;
          ytd_basic_wage: number;
          ytd_esi: number;
          ytd_gross_pay: number;
          ytd_hra: number;
          ytd_pf: number;
          ytd_pt: number;
          ytd_special_allowance: number;
          ytd_tds: number;
        };
        Insert: {
          created_at?: string;
          employee_id: string;
          financial_year: string;
          id?: string;
          last_payroll_run_id?: string | null;
          months_processed?: number;
          updated_at?: string;
          ytd_basic_wage?: number;
          ytd_esi?: number;
          ytd_gross_pay?: number;
          ytd_hra?: number;
          ytd_pf?: number;
          ytd_pt?: number;
          ytd_special_allowance?: number;
          ytd_tds?: number;
        };
        Update: {
          created_at?: string;
          employee_id?: string;
          financial_year?: string;
          id?: string;
          last_payroll_run_id?: string | null;
          months_processed?: number;
          updated_at?: string;
          ytd_basic_wage?: number;
          ytd_esi?: number;
          ytd_gross_pay?: number;
          ytd_hra?: number;
          ytd_pf?: number;
          ytd_pt?: number;
          ytd_special_allowance?: number;
          ytd_tds?: number;
        };
        Relationships: [
          {
            foreignKeyName: "payroll_ytd_accumulators_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payroll_ytd_accumulators_last_payroll_run_id_fkey";
            columns: ["last_payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      payslips: {
        Row: {
          asset_recovery: number;
          base_salary: number;
          basic_wage: number;
          casual_leave_days: number;
          comp_off_days: number;
          created_at: string;
          deduction_esi: number;
          deduction_other: number;
          deduction_pf: number;
          deduction_pt: number;
          deduction_tds: number;
          deductions: number;
          disbursement_channel: string;
          employee_id: string;
          employee_name: string;
          esi_number: string | null;
          fnf_settlement_id: string | null;
          gratuity: number;
          gross_pay: number;
          hra: number | null;
          id: string;
          late_arrivals: number;
          leave_encashment: number;
          loss_of_pay_days: number;
          manual_deductions: Json | null;
          net_pay: number;
          notice_recovery: number;
          on_duty_wfh_days: number;
          overtime_allowance: number | null;
          overtime_hours: number | null;
          paid_holidays: number;
          pan: string | null;
          payable_days: number;
          payroll_run_id: string | null;
          pdf_url: string | null;
          period_end: string;
          period_start: string;
          present_days: number;
          reimbursement_items: Json;
          reimbursements: number;
          special_allowance: number | null;
          total_deductions: number;
          uan: string | null;
          week_offs: number;
        };
        Insert: {
          asset_recovery?: number;
          base_salary?: number;
          basic_wage?: number;
          casual_leave_days?: number;
          comp_off_days?: number;
          created_at?: string;
          deduction_esi?: number;
          deduction_other?: number;
          deduction_pf?: number;
          deduction_pt?: number;
          deduction_tds?: number;
          deductions?: number;
          disbursement_channel?: string;
          employee_id: string;
          employee_name?: string;
          esi_number?: string | null;
          fnf_settlement_id?: string | null;
          gratuity?: number;
          gross_pay?: number;
          hra?: number | null;
          id?: string;
          late_arrivals?: number;
          leave_encashment?: number;
          loss_of_pay_days?: number;
          manual_deductions?: Json | null;
          net_pay?: number;
          notice_recovery?: number;
          on_duty_wfh_days?: number;
          overtime_allowance?: number | null;
          overtime_hours?: number | null;
          paid_holidays?: number;
          pan?: string | null;
          payable_days?: number;
          payroll_run_id?: string | null;
          pdf_url?: string | null;
          period_end: string;
          period_start: string;
          present_days?: number;
          reimbursement_items?: Json;
          reimbursements?: number;
          special_allowance?: number | null;
          total_deductions?: number;
          uan?: string | null;
          week_offs?: number;
        };
        Update: {
          asset_recovery?: number;
          base_salary?: number;
          basic_wage?: number;
          casual_leave_days?: number;
          comp_off_days?: number;
          created_at?: string;
          deduction_esi?: number;
          deduction_other?: number;
          deduction_pf?: number;
          deduction_pt?: number;
          deduction_tds?: number;
          deductions?: number;
          disbursement_channel?: string;
          employee_id?: string;
          employee_name?: string;
          esi_number?: string | null;
          fnf_settlement_id?: string | null;
          gratuity?: number;
          gross_pay?: number;
          hra?: number | null;
          id?: string;
          late_arrivals?: number;
          leave_encashment?: number;
          loss_of_pay_days?: number;
          manual_deductions?: Json | null;
          net_pay?: number;
          notice_recovery?: number;
          on_duty_wfh_days?: number;
          overtime_allowance?: number | null;
          overtime_hours?: number | null;
          paid_holidays?: number;
          pan?: string | null;
          payable_days?: number;
          payroll_run_id?: string | null;
          pdf_url?: string | null;
          period_end?: string;
          period_start?: string;
          present_days?: number;
          reimbursement_items?: Json;
          reimbursements?: number;
          special_allowance?: number | null;
          total_deductions?: number;
          uan?: string | null;
          week_offs?: number;
        };
        Relationships: [
          {
            foreignKeyName: "payslips_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payslips_fnf_settlement_id_fkey";
            columns: ["fnf_settlement_id"];
            isOneToOne: false;
            referencedRelation: "fnf_settlements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payslips_payroll_run_id_fkey";
            columns: ["payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      permissions: {
        Row: {
          description: string;
          key: string;
        };
        Insert: {
          description: string;
          key: string;
        };
        Update: {
          description?: string;
          key?: string;
        };
        Relationships: [];
      };
      pii_anonymised_employees: {
        Row: {
          anonymised_at: string;
          anonymised_by: string;
          employee_id: string;
          exit_date: string;
          retention_years: number;
          summary: Json;
        };
        Insert: {
          anonymised_at?: string;
          anonymised_by: string;
          employee_id: string;
          exit_date: string;
          retention_years: number;
          summary?: Json;
        };
        Update: {
          anonymised_at?: string;
          anonymised_by?: string;
          employee_id?: string;
          exit_date?: string;
          retention_years?: number;
          summary?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "pii_anonymised_employees_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: true;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      pii_retention_settings: {
        Row: {
          id: boolean;
          retention_years: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          id?: boolean;
          retention_years?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          id?: boolean;
          retention_years?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      probation_review_notices: {
        Row: {
          employee_id: string;
          probation_end_date: string;
          sent_at: string;
          window_days: number;
        };
        Insert: {
          employee_id: string;
          probation_end_date: string;
          sent_at?: string;
          window_days: number;
        };
        Update: {
          employee_id?: string;
          probation_end_date?: string;
          sent_at?: string;
          window_days?: number;
        };
        Relationships: [
          {
            foreignKeyName: "probation_review_notices_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      reimbursement_categories: {
        Row: {
          active: boolean;
          cap_amount: number | null;
          created_at: string;
          id: string;
          key: string;
          label: string;
          sort_order: number;
          taxable: boolean;
        };
        Insert: {
          active?: boolean;
          cap_amount?: number | null;
          created_at?: string;
          id?: string;
          key: string;
          label: string;
          sort_order?: number;
          taxable?: boolean;
        };
        Update: {
          active?: boolean;
          cap_amount?: number | null;
          created_at?: string;
          id?: string;
          key?: string;
          label?: string;
          sort_order?: number;
          taxable?: boolean;
        };
        Relationships: [];
      };
      reimbursement_claims: {
        Row: {
          amount: number;
          bill_number: string | null;
          category_id: string;
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_comment: string | null;
          description: string;
          employee_id: string;
          expense_date: string;
          first_approved_at: string | null;
          first_approved_by: string | null;
          forced: boolean;
          id: string;
          needs_second_approval: boolean;
          paid_on: string | null;
          payroll_run_id: string | null;
          payslip_id: string | null;
          receipt_document_id: string;
          status: string;
          taxable: boolean;
          updated_at: string;
          vendor_gstin: string | null;
        };
        Insert: {
          amount: number;
          bill_number?: string | null;
          category_id: string;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_comment?: string | null;
          description: string;
          employee_id: string;
          expense_date: string;
          first_approved_at?: string | null;
          first_approved_by?: string | null;
          forced?: boolean;
          id?: string;
          needs_second_approval?: boolean;
          paid_on?: string | null;
          payroll_run_id?: string | null;
          payslip_id?: string | null;
          receipt_document_id: string;
          status?: string;
          taxable?: boolean;
          updated_at?: string;
          vendor_gstin?: string | null;
        };
        Update: {
          amount?: number;
          bill_number?: string | null;
          category_id?: string;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_comment?: string | null;
          description?: string;
          employee_id?: string;
          expense_date?: string;
          first_approved_at?: string | null;
          first_approved_by?: string | null;
          forced?: boolean;
          id?: string;
          needs_second_approval?: boolean;
          paid_on?: string | null;
          payroll_run_id?: string | null;
          payslip_id?: string | null;
          receipt_document_id?: string;
          status?: string;
          taxable?: boolean;
          updated_at?: string;
          vendor_gstin?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "reimbursement_claims_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "reimbursement_categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_decided_by_fkey";
            columns: ["decided_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_first_approved_by_fkey";
            columns: ["first_approved_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_payroll_run_id_fkey";
            columns: ["payroll_run_id"];
            isOneToOne: false;
            referencedRelation: "payroll_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_payslip_id_fkey";
            columns: ["payslip_id"];
            isOneToOne: false;
            referencedRelation: "payslips";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_claims_receipt_document_id_fkey";
            columns: ["receipt_document_id"];
            isOneToOne: false;
            referencedRelation: "employee_documents";
            referencedColumns: ["id"];
          },
        ];
      };
      reimbursement_events: {
        Row: {
          action: string;
          actor_employee_id: string | null;
          actor_role: Database["public"]["Enums"]["app_role"] | null;
          claim_id: string;
          comment: string | null;
          created_at: string;
          id: string;
        };
        Insert: {
          action: string;
          actor_employee_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          claim_id: string;
          comment?: string | null;
          created_at?: string;
          id?: string;
        };
        Update: {
          action?: string;
          actor_employee_id?: string | null;
          actor_role?: Database["public"]["Enums"]["app_role"] | null;
          claim_id?: string;
          comment?: string | null;
          created_at?: string;
          id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reimbursement_events_actor_employee_id_fkey";
            columns: ["actor_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_events_claim_id_fkey";
            columns: ["claim_id"];
            isOneToOne: false;
            referencedRelation: "reimbursement_claims";
            referencedColumns: ["id"];
          },
        ];
      };
      reimbursement_settings: {
        Row: {
          id: boolean;
          second_approval_above: number | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          id?: boolean;
          second_approval_above?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          id?: boolean;
          second_approval_above?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      retention_archive: {
        Row: {
          archived_at: string;
          id: string;
          payload: Json;
          record_type: string;
          run_id: string | null;
          source_id: string;
        };
        Insert: {
          archived_at?: string;
          id?: string;
          payload: Json;
          record_type: string;
          run_id?: string | null;
          source_id: string;
        };
        Update: {
          archived_at?: string;
          id?: string;
          payload?: Json;
          record_type?: string;
          run_id?: string | null;
          source_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "retention_archive_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "retention_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      retention_policies: {
        Row: {
          action: string;
          description: string;
          enabled: boolean;
          implemented: boolean;
          label: string;
          record_type: string;
          retention_days: number;
          statutory_minimum_days: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          action?: string;
          description?: string;
          enabled?: boolean;
          implemented?: boolean;
          label: string;
          record_type: string;
          retention_days: number;
          statutory_minimum_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          action?: string;
          description?: string;
          enabled?: boolean;
          implemented?: boolean;
          label?: string;
          record_type?: string;
          retention_days?: number;
          statutory_minimum_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      retention_runs: {
        Row: {
          counts: Json;
          id: string;
          mode: string;
          started_at: string;
          started_by: string | null;
        };
        Insert: {
          counts?: Json;
          id?: string;
          mode: string;
          started_at?: string;
          started_by?: string | null;
        };
        Update: {
          counts?: Json;
          id?: string;
          mode?: string;
          started_at?: string;
          started_by?: string | null;
        };
        Relationships: [];
      };
      role_permissions: {
        Row: {
          permission_key: string;
          role_key: string;
          scope: string;
        };
        Insert: {
          permission_key: string;
          role_key: string;
          scope: string;
        };
        Update: {
          permission_key?: string;
          role_key?: string;
          scope?: string;
        };
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_key_fkey";
            columns: ["permission_key"];
            isOneToOne: false;
            referencedRelation: "permissions";
            referencedColumns: ["key"];
          },
        ];
      };
      salary_rules: {
        Row: {
          basic_percentage: number | null;
          cl_monthly_allowance: number | null;
          created_at: string;
          custom_week_off_days: number[] | null;
          esi_rate_percentage: number | null;
          esi_wage_ceiling: number | null;
          hra_percentage: number | null;
          id: string;
          late_arrivals_per_lop: number | null;
          max_cl_carry_forward: number | null;
          night_premium_multiplier: number | null;
          night_shift_end: string | null;
          night_shift_start: string | null;
          ot_daily_threshold_hours: number | null;
          ot_multiplier: number | null;
          ot_weekly_threshold_hours: number | null;
          pay_divisor_strategy: string | null;
          payroll_cutoff_day: number | null;
          pf_rate_percentage: number | null;
          pf_wage_ceiling: number | null;
          pt_amount: number | null;
          pt_slabs: Json | null;
          pt_state_rules: Json | null;
          pt_threshold_gross: number | null;
          rounding_rule: string | null;
          rounding_threshold_minutes: number | null;
          standard_days_per_period: number | null;
          team_id: string | null;
          updated_at: string;
          week_off_pattern: string | null;
        };
        Insert: {
          basic_percentage?: number | null;
          cl_monthly_allowance?: number | null;
          created_at?: string;
          custom_week_off_days?: number[] | null;
          esi_rate_percentage?: number | null;
          esi_wage_ceiling?: number | null;
          hra_percentage?: number | null;
          id?: string;
          late_arrivals_per_lop?: number | null;
          max_cl_carry_forward?: number | null;
          night_premium_multiplier?: number | null;
          night_shift_end?: string | null;
          night_shift_start?: string | null;
          ot_daily_threshold_hours?: number | null;
          ot_multiplier?: number | null;
          ot_weekly_threshold_hours?: number | null;
          pay_divisor_strategy?: string | null;
          payroll_cutoff_day?: number | null;
          pf_rate_percentage?: number | null;
          pf_wage_ceiling?: number | null;
          pt_amount?: number | null;
          pt_slabs?: Json | null;
          pt_state_rules?: Json | null;
          pt_threshold_gross?: number | null;
          rounding_rule?: string | null;
          rounding_threshold_minutes?: number | null;
          standard_days_per_period?: number | null;
          team_id?: string | null;
          updated_at?: string;
          week_off_pattern?: string | null;
        };
        Update: {
          basic_percentage?: number | null;
          cl_monthly_allowance?: number | null;
          created_at?: string;
          custom_week_off_days?: number[] | null;
          esi_rate_percentage?: number | null;
          esi_wage_ceiling?: number | null;
          hra_percentage?: number | null;
          id?: string;
          late_arrivals_per_lop?: number | null;
          max_cl_carry_forward?: number | null;
          night_premium_multiplier?: number | null;
          night_shift_end?: string | null;
          night_shift_start?: string | null;
          ot_daily_threshold_hours?: number | null;
          ot_multiplier?: number | null;
          ot_weekly_threshold_hours?: number | null;
          pay_divisor_strategy?: string | null;
          payroll_cutoff_day?: number | null;
          pf_rate_percentage?: number | null;
          pf_wage_ceiling?: number | null;
          pt_amount?: number | null;
          pt_slabs?: Json | null;
          pt_state_rules?: Json | null;
          pt_threshold_gross?: number | null;
          rounding_rule?: string | null;
          rounding_threshold_minutes?: number | null;
          standard_days_per_period?: number | null;
          team_id?: string | null;
          updated_at?: string;
          week_off_pattern?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "salary_rules_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      secure_document_links: {
        Row: {
          consumed_at: string | null;
          documents: Json;
          employee_id: string;
          expires_at: string;
          id: string;
          issued_at: string;
          issued_by: string;
          revoke_reason: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          token_hash: string;
        };
        Insert: {
          consumed_at?: string | null;
          documents: Json;
          employee_id: string;
          expires_at: string;
          id?: string;
          issued_at?: string;
          issued_by: string;
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          token_hash: string;
        };
        Update: {
          consumed_at?: string | null;
          documents?: Json;
          employee_id?: string;
          expires_at?: string;
          id?: string;
          issued_at?: string;
          issued_by?: string;
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "secure_document_links_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      teams: {
        Row: {
          created_at: string;
          department: string | null;
          id: string;
          lead_employee_id: string | null;
          name: string;
        };
        Insert: {
          created_at?: string;
          department?: string | null;
          id?: string;
          lead_employee_id?: string | null;
          name: string;
        };
        Update: {
          created_at?: string;
          department?: string | null;
          id?: string;
          lead_employee_id?: string | null;
          name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "teams_lead_employee_fk";
            columns: ["lead_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
      work_breaks: {
        Row: {
          created_at: string;
          employee_id: string;
          ended_at: string | null;
          id: string;
          kind: string;
          minutes: number | null;
          note: string | null;
          session_id: string;
          started_at: string;
        };
        Insert: {
          created_at?: string;
          employee_id: string;
          ended_at?: string | null;
          id?: string;
          kind?: string;
          minutes?: number | null;
          note?: string | null;
          session_id: string;
          started_at?: string;
        };
        Update: {
          created_at?: string;
          employee_id?: string;
          ended_at?: string | null;
          id?: string;
          kind?: string;
          minutes?: number | null;
          note?: string | null;
          session_id?: string;
          started_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "work_breaks_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_breaks_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "work_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      work_patterns: {
        Row: {
          config: Json;
          created_at: string;
          effective_from: string;
          effective_to: string | null;
          employee_id: string;
          id: string;
          pattern_type: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          effective_from?: string;
          effective_to?: string | null;
          employee_id: string;
          id?: string;
          pattern_type?: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          effective_from?: string;
          effective_to?: string | null;
          employee_id?: string;
          id?: string;
          pattern_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "work_patterns_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      work_session_corrections: {
        Row: {
          approver_id: string | null;
          created_at: string;
          id: string;
          reason: string;
          requested_break_minutes: number | null;
          requested_by: string;
          requested_check_in: string | null;
          requested_check_out: string | null;
          resolved_at: string | null;
          session_id: string;
          status: string;
        };
        Insert: {
          approver_id?: string | null;
          created_at?: string;
          id?: string;
          reason: string;
          requested_break_minutes?: number | null;
          requested_by: string;
          requested_check_in?: string | null;
          requested_check_out?: string | null;
          resolved_at?: string | null;
          session_id: string;
          status?: string;
        };
        Update: {
          approver_id?: string | null;
          created_at?: string;
          id?: string;
          reason?: string;
          requested_break_minutes?: number | null;
          requested_by?: string;
          requested_check_in?: string | null;
          requested_check_out?: string | null;
          resolved_at?: string | null;
          session_id?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "work_session_corrections_approver_id_fkey";
            columns: ["approver_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_session_corrections_requested_by_fkey";
            columns: ["requested_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_session_corrections_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "work_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      work_sessions: {
        Row: {
          auto_checked_out: boolean;
          break_minutes: number;
          check_in_at: string;
          check_out_at: string | null;
          created_at: string;
          date: string;
          employee_id: string;
          exception_resolved: boolean;
          id: string;
          is_missing_punch: boolean;
          missing_punch_confirmed_at: string | null;
          missing_punch_confirmed_by: string | null;
          missing_punch_note: string | null;
          missing_punch_outcome: string | null;
          note: string | null;
          punch_sequence: number;
          updated_at: string;
          worked_minutes: number | null;
        };
        Insert: {
          auto_checked_out?: boolean;
          break_minutes?: number;
          check_in_at?: string;
          check_out_at?: string | null;
          created_at?: string;
          date: string;
          employee_id: string;
          exception_resolved?: boolean;
          id?: string;
          is_missing_punch?: boolean;
          missing_punch_confirmed_at?: string | null;
          missing_punch_confirmed_by?: string | null;
          missing_punch_note?: string | null;
          missing_punch_outcome?: string | null;
          note?: string | null;
          punch_sequence?: number;
          updated_at?: string;
          worked_minutes?: number | null;
        };
        Update: {
          auto_checked_out?: boolean;
          break_minutes?: number;
          check_in_at?: string;
          check_out_at?: string | null;
          created_at?: string;
          date?: string;
          employee_id?: string;
          exception_resolved?: boolean;
          id?: string;
          is_missing_punch?: boolean;
          missing_punch_confirmed_at?: string | null;
          missing_punch_confirmed_by?: string | null;
          missing_punch_note?: string | null;
          missing_punch_outcome?: string | null;
          note?: string | null;
          punch_sequence?: number;
          updated_at?: string;
          worked_minutes?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "work_sessions_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      work_shift_settings: {
        Row: {
          checkin_grace_minutes: number;
          checkout_grace_minutes: number;
          end_time: string;
          id: number;
          max_daily_hours: number;
          start_time: string;
          updated_at: string;
        };
        Insert: {
          checkin_grace_minutes?: number;
          checkout_grace_minutes?: number;
          end_time?: string;
          id?: number;
          max_daily_hours?: number;
          start_time?: string;
          updated_at?: string;
        };
        Update: {
          checkin_grace_minutes?: number;
          checkout_grace_minutes?: number;
          end_time?: string;
          id?: number;
          max_daily_hours?: number;
          start_time?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accrue_leave_slot: {
        Args: {
          p_amount: number;
          p_annual_quota: number;
          p_code_id: string;
          p_employee_id: string;
          p_month: number;
          p_year: number;
        };
        Returns: boolean;
      };
      active_role_holder_count: {
        Args: {
          _except_user: string;
          _role: Database["public"]["Enums"]["app_role"];
        };
        Returns: number;
      };
      alumni_access_active: {
        Args: { _employee_id: string };
        Returns: boolean;
      };
      apply_attendance_overrides: {
        Args: {
          p_actor_employee_id: string;
          p_actor_role: Database["public"]["Enums"]["app_role"];
          p_actor_user_id: string;
          p_audit_action: string;
          p_cells: Json;
          p_comment: string;
        };
        Returns: Json;
      };
      approve_comp_off_credit: {
        Args: { p_approver_user_id: string; p_credit_id: string };
        Returns: boolean;
      };
      can: { Args: { _employee?: string; _perm: string }; Returns: boolean };
      can_access_payslip_file: {
        Args: { _object_name: string; _user_id: string };
        Returns: boolean;
      };
      can_act_on_chain: {
        Args: {
          _actor_employee_id: string;
          _chain_id: string;
          _owner_employee_id: string;
          _uid: string;
        };
        Returns: boolean;
      };
      can_edit_attendance:
        | { Args: { _employee_id: string }; Returns: boolean }
        | {
            Args: { _employee_id: string; _entry_date: string };
            Returns: boolean;
          };
      can_edit_work_break: { Args: { _session_id: string }; Returns: boolean };
      can_edit_work_session: {
        Args: { _date: string; _employee_id: string };
        Returns: boolean;
      };
      can_manage_team: { Args: { _team_id: string }; Returns: boolean };
      can_override: { Args: { _employee_id: string }; Returns: boolean };
      can_read_employee_document_file: {
        Args: { _object_name: string };
        Returns: boolean;
      };
      can_view_employee: {
        Args: { _target_employee_id: string };
        Returns: boolean;
      };
      can_view_request: { Args: { _request_id: string }; Returns: boolean };
      current_employee_id: { Args: never; Returns: string };
      current_employee_team_id: { Args: never; Returns: string };
      default_location_id: { Args: never; Returns: string };
      expire_stale_comp_off_credits: {
        Args: { p_today: string };
        Returns: Json;
      };
      finalize_fnf_settlement: {
        Args: {
          _actor_user_id: string;
          _expected: Json;
          _owner_override?: boolean;
          _payslip: Json;
          _settlement_id: string;
        };
        Returns: Json;
      };
      finalize_payroll_run: { Args: { _run_id: string }; Returns: undefined };
      has_org_permission: { Args: { _perm: string }; Returns: boolean };
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      home_bootstrap: {
        Args: { _month_end: string; _month_start: string; _today: string };
        Returns: Json;
      };
      is_active_employee_standing: {
        Args: {
          _active: boolean;
          _deleted_at: string;
          _is_archived: boolean;
          _offboarding_status: string;
        };
        Returns: boolean;
      };
      is_payroll_owner: { Args: { _user_id: string }; Returns: boolean };
      is_team_lead_of: { Args: { _team_id: string }; Returns: boolean };
      leave_code_weight:
        | { Args: { _code_id: string }; Returns: number }
        | { Args: { _code_id: string; _slot: string }; Returns: number };
      lock_leave_balance: {
        Args: { _code_id: string; _employee_id: string; _year: number };
        Returns: {
          accrued_days: number;
          carried_forward_days: number;
          code_id: string;
          created_at: string;
          employee_id: string;
          id: string;
          updated_at: string;
          used_days: number;
          year: number;
        };
        SetofOptions: {
          from: "*";
          to: "leave_balances";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      mark_first_login: { Args: never; Returns: undefined };
      next_letter_number: {
        Args: { _letter_type: string; _year: number };
        Returns: number;
      };
      payroll_locked_for: {
        Args: { _date: string; _employee_id: string };
        Returns: boolean;
      };
      people_view_ids: { Args: never; Returns: string[] };
      pii_anonymise_employee: {
        Args: { _actor: string; _employee_id: string };
        Returns: Json;
      };
      pii_anonymise_exempt: {
        Args: { _employee_id: string; _keys: string[]; _new: Json; _old: Json };
        Returns: boolean;
      };
      pii_documents_to_remove: {
        Args: { _employee_id: string };
        Returns: {
          document_id: string;
          storage_path: string;
        }[];
      };
      pii_payslip_files_to_remove: {
        Args: { _employee_id: string };
        Returns: {
          payslip_id: string;
          storage_path: string;
        }[];
      };
      pii_retention_candidates: {
        Args: never;
        Returns: {
          documents_to_remove: number;
          eligible_from: string;
          employee_code: string;
          employee_id: string;
          exit_date: string;
          letters: number;
          name: string;
          receipts_kept: number;
        }[];
      };
      pii_retention_years: { Args: never; Returns: number };
      publish_payroll_run: { Args: { _run_id: string }; Returns: undefined };
      publish_payroll_run_as_owner: {
        Args: { _reason: string; _run_id: string };
        Returns: undefined;
      };
      purge_stale_bulk_uploads: { Args: never; Returns: number };
      record_salary_revision: {
        Args: {
          _actor_user_id: string;
          _audit: Json;
          _employee_id: string;
          _expected_latest: string;
          _expected_salary: number;
          _plan: Json;
          _revised_by: string;
        };
        Returns: Json;
      };
      record_scheduled_route_failure: {
        Args: { _job_name: string; _reason: string };
        Returns: undefined;
      };
      regularization_date_allowed: {
        Args: { _date: string; _employee: string };
        Returns: boolean;
      };
      reopen_payroll_run: {
        Args: { _reason: string; _run_id: string };
        Returns: Json;
      };
      request_regularization: {
        Args: {
          _code_id: string;
          _date: string;
          _employee: string;
          _reason: string;
        };
        Returns: string;
      };
      require_aal2_for_privileged: { Args: never; Returns: undefined };
      retention_archive_rows: {
        Args: { _ids: string[]; _run: string; _type: string };
        Returns: number;
      };
      retention_candidates: {
        Args: { _cutoff: string; _type: string };
        Returns: string[];
      };
      retention_cutoff: { Args: { _days: number }; Returns: string };
      retention_delete_rows: {
        Args: { _ids: string[]; _type: string };
        Returns: number;
      };
      retention_employee_archived: {
        Args: { _employee_id: string };
        Returns: boolean;
      };
      retention_in_open_run: { Args: { _date: string }; Returns: boolean };
      retention_run: {
        Args: { _mode: string; _started_by: string };
        Returns: Json;
      };
      revoke_role_guarded: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      rollover_leave_balances: {
        Args: { p_from_year: number; p_to_year: number };
        Returns: number;
      };
      run_is_published: { Args: { _run_id: string }; Returns: boolean };
      set_payroll_owner: {
        Args: { _is_owner: boolean; _reason: string; _user_id: string };
        Returns: undefined;
      };
      signup_open: { Args: never; Returns: boolean };
      skip_level_report_ids: { Args: never; Returns: string[] };
      stage_has_approver: {
        Args: {
          _owner_employee_id: string;
          _role: Database["public"]["Enums"]["app_role"];
        };
        Returns: boolean;
      };
      sync_asset_clearances: { Args: { _employee: string }; Returns: number };
      transition_cancellation: {
        Args: { _action: string; _comment: string; _request_id: string };
        Returns: Json;
      };
      transition_reimbursement: {
        Args: { _action: string; _claim_id: string; _comment: string };
        Returns: Json;
      };
      transition_request: {
        Args: { _action: string; _comment: string; _request_id: string };
        Returns: Json;
      };
      transition_result: {
        Args: {
          _completed: number;
          _needs_review: boolean;
          _next_order: number;
          _next_role: string;
          _owner: string;
          _skipped: number[];
          _status: string;
        };
        Returns: Json;
      };
      trigger_scheduled_route: {
        Args: { _job_name: string; _path: string };
        Returns: undefined;
      };
    };
    Enums: {
      app_role: "employee" | "team_lead" | "manager" | "hr_admin" | "admin";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: ["employee", "team_lead", "manager", "hr_admin", "admin"],
    },
  },
} as const;
