-- 0148: darker default colours for WFH and CCL.
--
-- White or ink text on the 0000 defaults misses the WCAG AA 4.5:1 contrast ratio: WFH #6366f1
-- reaches 4.47 and CCL #a855f7 reaches 4.48. The replacements are a darker shade of the same hue
-- (white text: 6.29 and 5.38). Only rows still on the old default change, so a colour HR picked
-- is kept, and running this again does nothing.
UPDATE public.attendance_codes
SET color = '#4f46e5'
WHERE short_code = 'WFH' AND lower(color) = '#6366f1';

UPDATE public.attendance_codes
SET color = '#9333ea'
WHERE short_code = 'CCL' AND lower(color) = '#a855f7';
