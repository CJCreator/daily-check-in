export type Draft = {
  id?: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
  /** Null: every location. */
  location_id: string | null;
};

export type ImportRow = {
  holiday_date: string;
  name: string;
  is_optional: boolean;
};
