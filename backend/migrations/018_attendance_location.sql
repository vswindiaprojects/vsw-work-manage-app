ALTER TABLE attendance ADD COLUMN check_in_lat DECIMAL(10, 7) NULL AFTER check_in;
ALTER TABLE attendance ADD COLUMN check_in_lng DECIMAL(10, 7) NULL AFTER check_in_lat;
ALTER TABLE attendance ADD COLUMN check_in_accuracy SMALLINT UNSIGNED NULL AFTER check_in_lng;
ALTER TABLE attendance ADD COLUMN check_out_lat DECIMAL(10, 7) NULL AFTER check_out;
ALTER TABLE attendance ADD COLUMN check_out_lng DECIMAL(10, 7) NULL AFTER check_out_lat;
ALTER TABLE attendance ADD COLUMN check_out_accuracy SMALLINT UNSIGNED NULL AFTER check_out_lng;
