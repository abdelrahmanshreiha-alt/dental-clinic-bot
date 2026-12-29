-- Dental clinic DEMO: booking functions.
-- Safe to run again after an edit (CREATE OR REPLACE).

-- Every slot of a day, booked or not. The ONLY place that knows the clinic
-- hours: Mon-Sat, 09:00-17:00 Beirut time, 30-minute slots.
CREATE OR REPLACE FUNCTION clinic_slots(p_date date)
RETURNS TABLE (slot_start timestamptz, slot_end timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT s AT TIME ZONE 'Asia/Beirut',
         (s + interval '30 minutes') AT TIME ZONE 'Asia/Beirut'
  FROM generate_series(p_date + time '09:00', p_date + time '16:30', interval '30 minutes') AS s
  WHERE extract(isodow FROM p_date) <= 6   -- 1 = Monday, 7 = Sunday
$$;

-- Slots that can still be booked. local_time is the Beirut time as text, for
-- showing to people; pass slot_start back to book_appointment.
CREATE OR REPLACE FUNCTION get_free_slots(p_doctor text, p_date date)
RETURNS TABLE (slot_start timestamptz, slot_end timestamptz, local_time text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM doctors d WHERE d.name = p_doctor) THEN
    RAISE EXCEPTION 'unknown doctor: %', p_doctor;
  END IF;

  RETURN QUERY
  SELECT s.slot_start, s.slot_end,
         to_char(s.slot_start AT TIME ZONE 'Asia/Beirut', 'HH24:MI')
  FROM clinic_slots(p_date) AS s
  WHERE s.slot_start > now()
    AND NOT EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.doctor = p_doctor
        AND a.status = 'booked'
        AND a.during && tstzrange(s.slot_start, s.slot_end)
    )
  ORDER BY s.slot_start;
END $$;

-- result: ok | slot_taken | outside_hours | in_past
-- appointment_id is only set when result = 'ok'.
-- A time that is not on the 30-minute grid (10:15) counts as outside_hours.
CREATE OR REPLACE FUNCTION book_appointment(
  p_doctor text, p_patient_ref text, p_start timestamptz,
  OUT result text, OUT appointment_id integer)
LANGUAGE plpgsql AS $$
DECLARE
  v_end timestamptz;
BEGIN
  IF p_start IS NULL THEN
    RAISE EXCEPTION 'p_start is required';
  END IF;

  IF p_start <= now() THEN
    result := 'in_past';
    RETURN;
  END IF;

  SELECT s.slot_end INTO v_end
  FROM clinic_slots((p_start AT TIME ZONE 'Asia/Beirut')::date) AS s
  WHERE s.slot_start = p_start;
  IF NOT FOUND THEN
    result := 'outside_hours';
    RETURN;
  END IF;

  -- No "is it free?" check first: two callers could both see it free. The
  -- constraint decides. ON CONFLICT rather than catching the error, because
  -- simultaneous plain INSERTs on an exclusion constraint can deadlock.
  INSERT INTO appointments (doctor, patient_ref, during)
  VALUES (p_doctor, p_patient_ref, tstzrange(p_start, v_end))
  ON CONFLICT ON CONSTRAINT appointments_no_overlap DO NOTHING
  RETURNING id INTO appointment_id;

  result := CASE WHEN FOUND THEN 'ok' ELSE 'slot_taken' END;
END $$;

-- Returns: ok | not_found | already_cancelled
-- The patient ref must match, so nobody can cancel by guessing an id.
CREATE OR REPLACE FUNCTION cancel_appointment(p_appointment_id integer, p_patient_ref text)
RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
BEGIN
  SELECT a.status INTO v_status
  FROM appointments a
  WHERE a.id = p_appointment_id AND a.patient_ref = p_patient_ref
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  ELSIF v_status = 'cancelled' THEN
    RETURN 'already_cancelled';
  END IF;

  UPDATE appointments SET status = 'cancelled' WHERE id = p_appointment_id;
  RETURN 'ok';
END $$;
