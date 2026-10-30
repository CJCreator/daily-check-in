export type Draft = {
  id?: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
};

export type ImportRow = {
  holiday_date: string;
  name: string;
  is_optional: boolean;
};
