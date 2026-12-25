import 'package:flutter/material.dart';
import '../../services/api_service.dart';
import '../../services/api_errors.dart';
import '../../utils/arena_desk.dart';
import '../session_editor.dart';

class SessionInbox extends StatefulWidget {
  final int? venueId;
  final Future<void> Function() refresh;
  final int version;
  const SessionInbox(
      {super.key, this.venueId, required this.refresh, required this.version});
  @override
  State<SessionInbox> createState() => _SessionInboxState();
}

class _SessionInboxState extends State<SessionInbox> {
  Map? data;
  bool busy = false;
  String? error;
  int version = 0;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void didUpdateWidget(SessionInbox old) {
    super.didUpdateWidget(old);
    if (old.version != widget.version) load();
  }

  Future<void> load() async {
    final id = ++version;
    try {
      final r = await ApiService().dio.get('/bookings/planning',
          queryParameters: {
            if (widget.venueId != null) 'venueId': widget.venueId
          });
      if (mounted && version == id) {
        setState(() {
          data = r.data['data'];
          error = null;
        });
      }
    } catch (e) {
      if (mounted && version == id) setState(() => error = apiErrorMessage(e));
    }
  }

  Future<void> act(String path, Map body, String message) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await ApiService().dio.post('/bookings/$path', data: body);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
      await widget.refresh();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> renew(Map group, List sessions) => act(
      'renew',
      {
        'week': group['week'],
        'venueId': group['venueId'],
        'sessions': sessions
      },
      sessions.isEmpty ? 'Week skipped' : 'Schedule published');
  Future<void> edit(Map group) async {
    final rows = arenaMaps(group['sessions']);
    final result = await showDialog<bool>(
        context: context,
        builder: (dialog) => StatefulBuilder(builder: (context, update) {
              return AlertDialog(
                  title: const Text('Edit next sessions'),
                  content: SizedBox(
                      width: 400,
                      child: SingleChildScrollView(
                          child:
                              Column(mainAxisSize: MainAxisSize.min, children: [
                        for (final s in rows)
                          Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(s['date']),
                                Wrap(children: [
                                  for (final key in ['startTime', 'endTime'])
                                    TextButton(
                                        onPressed: () async {
                                          final t = await pickMinutes(
                                              context, arenaMinutes(s[key]));
                                          if (t != null && context.mounted) {
                                            update(() => s[key] = clockTime(t));
                                          }
                                        },
                                        child: Text(s[key])),
                                  IconButton(
                                      tooltip: 'Remove session',
                                      icon: const Icon(
                                          Icons.remove_circle_outline),
                                      onPressed: () =>
                                          update(() => rows.remove(s)))
                                ]),
                                const Divider()
                              ])
                      ]))),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(dialog),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: rows.isEmpty ||
                                rows.any((s) =>
                                    arenaMinutes(s['endTime']) <=
                                    arenaMinutes(s['startTime']))
                            ? null
                            : () => Navigator.pop(dialog, true),
                        child: const Text('Publish changes'))
                  ]);
            }));
    if (result == true && mounted) await renew(group, rows);
  }

  @override
  Widget build(BuildContext context) {
    if (error != null) {
      return TextButton(
          onPressed: load,
          child: const Text('Retry requests and weekly schedule'));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final r in arenaMaps(data?['requests']))
        Card(
            child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                          "${r['venue']['name']} · Request from ${r['user']['name']}",
                          style: Theme.of(context).textTheme.titleMedium),
                      Text(
                          "${r['date'].split('T').first} · ${r['startTime']} – ${r['endTime']} PKT"),
                      Wrap(children: [
                        for (final approve in [true, false])
                          TextButton(
                              onPressed: busy
                                  ? null
                                  : () => act(
                                      "requests/${r['id']}",
                                      {'approve': approve},
                                      approve
                                          ? 'Session approved'
                                          : 'Request declined'),
                              child: Text(approve ? 'Approve' : 'Decline'))
                      ])
                    ]))),
      for (final group in arenaMaps(data?['renewals']))
        Card(
            child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text("Repeat last week at ${group['name']}?",
                          style: Theme.of(context).textTheme.titleMedium),
                      Text(
                          "${group['sessions'].length} times to copy for the week of ${group['week']}. Existing sessions stay in place."),
                      Wrap(children: [
                        FilledButton(
                            onPressed: busy
                                ? null
                                : () => renew(group, group['sessions']),
                            child: const Text('Repeat week')),
                        TextButton(
                            onPressed: busy ? null : () => edit(group),
                            child: const Text('Edit and repeat')),
                        TextButton(
                            onPressed: busy ? null : () => renew(group, []),
                            child: const Text('Skip week'))
                      ])
                    ])))
    ]);
  }
}
