import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:dio/dio.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'api_errors.dart';
import 'api_service.dart';

class PaymentService {
  static Future<void> checkout(BuildContext context, int paymentId) =>
      Navigator.push<void>(context,
          MaterialPageRoute(builder: (_) => TransferScreen(paymentId)));

  static Future<void> afterBooking(BuildContext context, Map record) async {
    final due = DateTime.tryParse(record['expiresAt'] ?? '')?.toLocal();
    final slot = record['slot'];
    await Navigator.of(context).pushAndRemoveUntil<void>(
        MaterialPageRoute(
            builder: (page) => Scaffold(
                  appBar: AppBar(title: const Text('Session reserved')),
                  body: ListView(padding: const EdgeInsets.all(20), children: [
                    if (slot != null) ...[
                      Text(slot['venue']['name'],
                          style: Theme.of(page).textTheme.titleLarge),
                      Text(
                          "${slot['date'].split('T').first} · ${slot['startTime']} – ${slot['endTime']} PKT"),
                    ],
                    const SizedBox(height: 20),
                    Text("Rs. ${record['finalPrice']} due",
                        style: Theme.of(page).textTheme.headlineMedium),
                    Text("Reference  PAY-${record['paymentId']}"),
                    const SizedBox(height: 16),
                    Text(
                        'Submit your payment screenshot ${due == null ? "within 30 minutes" : "by ${DateFormat.yMMMd().add_jm().format(due)}"} to keep your session. You can pay later from My bookings.'),
                    const SizedBox(height: 24),
                    FilledButton(
                        onPressed: () => Navigator.of(page).pushReplacement(
                            MaterialPageRoute<void>(
                                builder: (_) =>
                                    TransferScreen(record['paymentId']))),
                        child: const Text('Pay now')),
                    TextButton(
                        onPressed: () => Navigator.pop(page),
                        child: const Text('Pay later')),
                  ]),
                )),
        (route) => route.isFirst);
  }
}

class TransferScreen extends StatefulWidget {
  final int id;
  const TransferScreen(this.id, {super.key});
  @override
  State<TransferScreen> createState() => _TransferState();
}

class _TransferState extends State<TransferScreen> {
  final api = ApiService().dio;
  Map? details;
  String? error;
  bool busy = false;
  XFile? file;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() => error = null);
    try {
      final response =
          await api.post('/payments/checkout', data: {'paymentId': widget.id});
      if (mounted) setState(() => details = response.data['data']);
    } catch (e) {
      if (mounted) {
        setState(() => error = e is DioException &&
                e.response?.statusCode == 503
            ? 'Bank details unavailable. Contact staff before transferring funds.'
            : apiErrorMessage(e));
      }
    }
  }

  Future<void> submit() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (file == null) {
        final picked = await ImagePicker().pickImage(
            source: ImageSource.gallery,
            maxWidth: 2400,
            maxHeight: 3000,
            imageQuality: 90,
            requestFullMetadata: false);
        if (!mounted || picked == null) return;
        if (await picked.length() > 4194304) {
          if (mounted) setState(() => error = 'Choose an image up to 4 MB.');
          return;
        }
        if (mounted) setState(() => file = picked);
        return;
      }
      final bytes = await file!.readAsBytes();
      await api.post('/payments/${widget.id}/proof',
          data: bytes,
          options: Options(
              contentType: bytes.isNotEmpty && bytes.first == 137
                  ? 'image/png'
                  : 'image/jpeg'));
      if (mounted) setState(() => details = {...details!, 'reviewing': true});
    } catch (e) {
      if (mounted) setState(() => error = apiErrorMessage(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = details;
    final due = DateTime.tryParse(d?['expiresAt'] ?? '')?.toLocal();
    return Scaffold(
        appBar: AppBar(title: const Text('Bank transfer')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (error != null)
            Text(error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          if (d == null)
            if (error == null)
              const Center(child: CircularProgressIndicator())
            else
              TextButton(onPressed: load, child: const Text('Retry'))
          else ...[
            Text('${d['currency']} ${d['amount']}',
                style: Theme.of(context).textTheme.headlineMedium),
            SelectableText('Reference  PAY-${widget.id}'),
            const SizedBox(height: 20),
            if (d['reviewing'] == true) ...[
              const Text(
                  'Receipt submitted. Staff will check the transfer before confirming. Please don’t pay again.'),
              FilledButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Done'))
            ] else ...[
              if (d['rejected'] == true)
                const Text(
                    'Receipt rejected. Upload a corrected receipt or contact staff if funds were deducted.'),
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(d['bank'],
                                style: Theme.of(context).textTheme.titleLarge),
                            SelectableText(d['title']),
                            const SizedBox(height: 16),
                            const Text('Account / IBAN'),
                            Row(children: [
                              Expanded(
                                  child: SelectableText(d['account'],
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleMedium)),
                              IconButton(
                                  tooltip: 'Copy account number',
                                  icon: const Icon(Icons.copy_outlined),
                                  onPressed: () async {
                                    final messenger =
                                        ScaffoldMessenger.of(context);
                                    try {
                                      await Clipboard.setData(
                                          ClipboardData(text: d['account']));
                                      if (mounted) {
                                        messenger.showSnackBar(const SnackBar(
                                            content:
                                                Text('Account number copied')));
                                      }
                                    } on PlatformException {
                                      if (mounted) {
                                        messenger.showSnackBar(const SnackBar(
                                            content: Text(
                                                'Select the number to copy it manually.')));
                                      }
                                    }
                                  }),
                            ]),
                          ]))),
              const SizedBox(height: 16),
              const Text(
                  'Transfer the exact amount using the reference above, then upload your payment screenshot (JPEG or PNG, up to 4 MB).'),
              if (due != null)
                Text('Submit by ${DateFormat.yMMMd().add_jm().format(due)}'),
              if (file != null)
                TextButton(
                    onPressed: busy ? null : () => setState(() => file = null),
                    child: Text('Remove ${file!.name}')),
              FilledButton(
                  onPressed: busy ? null : submit,
                  child: Text(busy
                      ? 'Please wait…'
                      : file == null
                          ? 'Choose receipt'
                          : 'Submit receipt')),
              TextButton(
                  onPressed: busy ? null : () => Navigator.pop(context),
                  child: const Text('Pay later')),
            ]
          ]
        ]));
  }
}
