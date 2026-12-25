import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/api_service.dart';
import '../services/api_errors.dart';
import '../utils/arena_desk.dart';

DateTime sessionDay(DateTime d, int days) =>
    DateTime(d.year, d.month, d.day + days);
DateTime monthThrough(DateTime start) {
  final next = DateTime(start.year, start.month + 1, start.day);
  return next.day == start.day
      ? sessionDay(next, -1)
      : DateTime(next.year, next.month, 0);
}

String clockTime(int minutes) =>
    '${(minutes ~/ 60).toString().padLeft(2, '0')}:${(minutes % 60).toString().padLeft(2, '0')}';
Future<int?> pickMinutes(BuildContext context, int time) async {
  final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: time ~/ 60, minute: time % 60));
  return t == null ? null : t.hour * 60 + t.minute;
}

class SessionEditor extends StatefulWidget {
  final Map venue;
  final DateTime date;
  final bool customer;
  const SessionEditor(
      {super.key,
      required this.venue,
      required this.date,
      this.customer = false});
  @override
  State<SessionEditor> createState() => _SessionEditorState();
}

class _SessionEditorState extends State<SessionEditor> {
  late DateTime first, custom;
  int start = 17 * 60, end = 18 * 60;
  int? duration = 60;
  final days = {1, 2, 3, 4, 5, 6, 0};
  String mode = 'Once';
  String? error;
  bool busy = false;
  @override
  void initState() {
    super.initState();
    first = widget.date.isBefore(arenaToday()) ? arenaToday() : widget.date;
    if (!arenaInstant(arenaDate(first), clockTime(start))
        .isAfter(DateTime.now())) {
      first = sessionDay(first, 1);
    }
    custom = sessionDay(first, 6);
  }

  DateTime get last => switch (mode) {
        'One week' => sessionDay(first, 6),
        'One month' => monthThrough(first),
        'Custom range' => custom,
        _ => first
      };
  List<DateTime> get selected {
    final dates = <DateTime>[];
    for (var d = first; !d.isAfter(last); d = sessionDay(d, 1)) {
      if (mode == 'Once' || days.contains(d.weekday % 7)) dates.add(d);
    }
    return dates;
  }

  Future<void> pickDay(bool from) async {
    final d = await showDatePicker(
        context: context,
        initialDate: from ? first : custom,
        firstDate: from ? arenaToday() : first,
        lastDate:
            from ? sessionDay(arenaToday(), 3650) : sessionDay(first, 365));
    if (d == null || !mounted) return;
    setState(() {
      if (from) {
        first = d;
        custom = sessionDay(d, 6);
      } else {
        custom = d;
      }
    });
  }

  Future<void> pickTime(bool from) async {
    final t = await pickMinutes(context, from ? start : end % 1440);
    if (t == null || !mounted) return;
    setState(() {
      if (from) {
        start = t;
        if (duration != null) end = start + duration!;
      } else {
        end = t;
        duration = null;
      }
    });
  }

  Future<void> submit() async {
    final dates = selected;
    if (busy || dates.isEmpty) return;
    if (end <= start || end >= 1440) {
      setState(
          () => error = 'Choose an end time after the start on the same day.');
      return;
    }
    if (!arenaInstant(arenaDate(dates.first), clockTime(start))
        .isAfter(DateTime.now())) {
      setState(() => error = 'Choose a future start in Pakistan time.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await ApiService().dio.post(
          widget.customer ? '/bookings/requests' : '/bookings/slots',
          data: {
            'venueId': widget.venue['id'],
            'date': arenaDate(first),
            'startTime': clockTime(start),
            'endTime': clockTime(end),
            if (mode != 'Once') ...{
              'weekdays': days.toList(),
              'repeatUntil': arenaDate(last)
            }
          });
      if (mounted) Navigator.pop(context, dates.first);
    } catch (e) {
      if (mounted) {
        setState(() {
          error = apiErrorMessage(e);
          busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final sport = widget.venue['sport']?['name'] ?? '';
    final options =
        RegExp('football|soccer|padel', caseSensitive: false).hasMatch(sport)
            ? [60, 90]
            : RegExp('cricket', caseSensitive: false).hasMatch(sport)
                ? [60, 120]
                : [30, 60];
    final dates = selected;
    return Scaffold(
        appBar: AppBar(
            title:
                Text(widget.customer ? 'Custom session' : 'Publish sessions')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Text(widget.venue['name'] ?? 'Venue',
              style: Theme.of(context).textTheme.titleLarge),
          Text('$sport · Pakistan time'),
          if (widget.venue['openingTime'] != null)
            Text(
                "Open ${widget.venue['openingTime']} – ${widget.venue['closingTime']}"),
          const SizedBox(height: 16),
          OutlinedButton.icon(
              icon: const Icon(Icons.calendar_today),
              onPressed: () => pickDay(true),
              label: Text(DateFormat.yMMMEd().format(first))),
          const SizedBox(height: 16),
          const Text('Duration'),
          Wrap(spacing: 8, children: [
            for (final n in options)
              ChoiceChip(
                  label: Text('$n min'),
                  selected: duration == n,
                  onSelected: (_) => setState(() {
                        duration = n;
                        end = start + n;
                      })),
            ChoiceChip(
                label: const Text('Custom'),
                selected: duration == null,
                onSelected: (_) => pickTime(false))
          ]),
          Wrap(spacing: 12, children: [
            OutlinedButton(
                onPressed: () => pickTime(true),
                child: Text('Starts  ${arenaTime(clockTime(start))}')),
            OutlinedButton(
                onPressed: () => pickTime(false),
                child: Text(end >= 1440
                    ? 'Choose end'
                    : 'Ends  ${arenaTime(clockTime(end))}'))
          ]),
          const SizedBox(height: 16),
          if (widget.customer)
            const Text(
                'Choose a free time. Once approved, return to this date to book and pay at the venue’s session price.')
          else ...[
            DropdownButtonFormField<String>(
                initialValue: mode,
                decoration: const InputDecoration(labelText: 'Repeat'),
                items: [
                  for (final item in [
                    'Once',
                    'One week',
                    'One month',
                    'Custom range'
                  ])
                    DropdownMenuItem(value: item, child: Text(item))
                ],
                onChanged: (value) => setState(() => mode = value!)),
            if (mode != 'Once') ...[
              const SizedBox(height: 12),
              if (mode == 'Custom range')
                OutlinedButton(
                    onPressed: () => pickDay(false),
                    child: Text('Through ${DateFormat.yMMMd().format(last)}')),
              Wrap(spacing: 6, children: [
                for (final d in [1, 2, 3, 4, 5, 6, 0])
                  FilterChip(
                      label: Text(
                          ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]),
                      selected: days.contains(d),
                      onSelected: (on) => setState(() {
                            if (on) {
                              days.add(d);
                            } else {
                              days.remove(d);
                            }
                          }))
              ]),
              Text(
                  '${dates.length} sessions through ${DateFormat.yMMMd().format(last)}. A conflict stops the entire batch.'),
            ]
          ],
          if (error != null)
            Text(error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          const SizedBox(height: 20),
          FilledButton(
              onPressed: busy || dates.isEmpty ? null : submit,
              child: Text(busy
                  ? 'Saving…'
                  : widget.customer
                      ? 'Send request'
                      : 'Publish sessions'))
        ]));
  }
}
