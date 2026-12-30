-- 0175: the employee documents bucket takes files up to 3 MB (item 77).
-- Why: hosting refuses a request over 4.5 MB, so the 10 MB promise could never be kept.
-- The table's 10 MB check stays, so documents already stored can still be edited and archived.
-- Undo: UPDATE storage.buckets SET file_size_limit = 10485760 WHERE id = 'employee-documents';
-- Safe to run twice.
UPDATE storage.buckets SET file_size_limit = 3145728 WHERE id = 'employee-documents';
