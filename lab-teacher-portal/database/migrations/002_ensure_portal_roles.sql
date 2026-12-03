INSERT INTO roles (role_name)
VALUES ('student'), ('lecturer'), ('lab_teacher'), ('admin')
ON CONFLICT (role_name) DO NOTHING;
