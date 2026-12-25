import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/api_service.dart';
import '../services/api_errors.dart';
import 'entry_qr_scanner_screen.dart';

class MemberCheckScreen extends StatefulWidget {
  const MemberCheckScreen({super.key});
  @override
  State<MemberCheckScreen> createState() => _MemberCheckState();
}

class _MemberCheckState extends State<MemberCheckScreen> {
  final code = TextEditingController();
  bool busy = false;
  Map? result;
  String? error;

  @override
  void dispose() {
    code.dispose();
    super.dispose();
  }

  Future<void> scan() async {
    setState(() {
      result = null;
      error = null;
    });
    final raw = await Navigator.push<String>(
        context,
        MaterialPageRoute(
            builder: (_) => const EntryQrScannerScreen(member: true)));
    if (!mounted || raw == null) return;
    if (!RegExp(r'^M-\d{6,10}$').hasMatch(raw)) {
      setState(() {
        code.clear();
        error = 'Use a membership QR code or enter a member ID.';
      });
      return;
    }
    code.text = raw;
    await check();
  }

  Future<void> check() async {
    if (busy) return;
    FocusScope.of(context).unfocus();
    final value = code.text.trim();
    if (value.isEmpty) {
      setState(() {
        result = null;
        error = 'Enter a member ID.';
      });
      return;
    }
    setState(() {
      busy = true;
      result = null;
      error = null;
    });
    try {
      final r = await ApiService()
          .dio
          .get('/membership/verify', queryParameters: {'code': value});
      if (mounted) setState(() => result = r.data['data']);
    } catch (e) {
      if (mounted) setState(() => error = apiErrorMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final card = result;
    final active = card?['status'] == 'ACTIVE';
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
        appBar: AppBar(title: const Text('Verify membership')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          FilledButton.icon(
              onPressed: busy ? null : scan,
              icon: const Icon(Icons.qr_code_scanner),
              label: const Text('Scan membership QR')),
          const SizedBox(height: 24),
          TextField(
              controller: code,
              enabled: !busy,
              textCapitalization: TextCapitalization.characters,
              decoration: const InputDecoration(
                  labelText: 'Member ID', hintText: 'M-000123'),
              onChanged: (_) => setState(() {
                    result = null;
                    error = null;
                  }),
              onSubmitted: (_) => check()),
          const SizedBox(height: 12),
          OutlinedButton(
              onPressed: busy ? null : check,
              child: Text(busy ? 'Checking…' : 'Check membership')),
          const SizedBox(height: 20),
          if (error != null)
            Text(error!, style: TextStyle(color: colors.error)),
          if (card != null)
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(children: [
                      Icon(active ? Icons.verified_outlined : Icons.block,
                          size: 40,
                          color: active ? colors.primary : colors.error),
                      const SizedBox(height: 12),
                      Text(card['name'],
                          style: Theme.of(context).textTheme.titleLarge),
                      Text(card['memberId']),
                      const SizedBox(height: 12),
                      Text(
                          active
                              ? "${card['tier']} · Active"
                              : "No active membership · ${card['status']}",
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.titleMedium),
                      if (card['endDate'] != null)
                        Text(
                            "Expiry · ${DateFormat.yMMMd().format(DateTime.parse(card['endDate']).toUtc().add(const Duration(hours: 5)))} PKT"),
                      if (card['checkedAt'] != null)
                        Text(
                            "Checked ${DateFormat.jm().format(DateTime.parse(card['checkedAt']).toLocal())}"),
                      TextButton(
                          onPressed: () => setState(() {
                                code.clear();
                                result = null;
                              }),
                          child: const Text('Check another member'))
                    ])))
        ]));
  }
}
