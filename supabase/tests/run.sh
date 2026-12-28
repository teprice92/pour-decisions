#!/bin/sh
# Checks the database rules against a throwaway local Postgres database: sh supabase/tests/run.sh
# Uses the usual PG* variables, and needs a user that can create databases and roles.
set -e
cd "$(dirname "$0")"; DB=pd_rules_test
psql -qd postgres -c "drop database if exists $DB" -c "create database $DB"
psql -qtAd $DB -o /dev/null -v ON_ERROR_STOP=1 -f stub.sql $(for f in ../migrations/*.sql; do echo "-f $f"; done) -f safeupdate.sql -f rules.sql -f settings.sql -f live.sql -f voices.sql -f invite.sql
psql -qd postgres -c "drop database $DB"
echo "Database rules OK"
