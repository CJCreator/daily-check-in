-- 0108: Attendance code for Leave Without Pay (LWP) and shortfall conversion (Ticket 07)

INSERT INTO public.attendance_codes (short_code, label, day_weight, payroll_treatment, self_punchable, archived, color)
VALUES ('LWP', 'Leave Without Pay', 1.0, 'unpaid_loss_of_pay', false, false, '#ef4444')
ON CONFLICT (short_code) DO NOTHING;
