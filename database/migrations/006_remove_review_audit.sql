-- Remove the unused table only if it is empty.
LOCK TABLE public.review_audit IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.review_audit) THEN
        RAISE EXCEPTION
            'review_audit contains records. Removal cancelled.';
    END IF;
END;
$$;

DROP TABLE public.review_audit;