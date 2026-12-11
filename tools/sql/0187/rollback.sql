-- Rollback of 20261001000187: removes incentive.own and its grants. After this, update the web app first (the sidebar would hide My incentives for everyone).
DELETE FROM app.role_permission WHERE permission_code = 'incentive.own';
DELETE FROM app.permission WHERE code = 'incentive.own';
