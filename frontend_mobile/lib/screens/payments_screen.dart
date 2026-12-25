import 'dart:typed_data';
import 'package:dio/dio.dart';
import '../services/api_errors.dart';
import '../services/live_refresh.dart';
import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/payment_service.dart';
import 'bank_settings_screen.dart';

class PaymentsScreen extends StatefulWidget {
  const PaymentsScreen({super.key, this.admin = false, this.paymentId});
  final int? paymentId;
  final bool admin;
  @override
  State<PaymentsScreen> createState() => _PaymentsScreenState();
}

class _PaymentsScreenState extends State<PaymentsScreen>
    with LiveRefresh<PaymentsScreen> {
  @override
  List<String> get liveResources => ['payments', 'bookings'];
  @override
  Future<void> refreshForLiveUpdates() => load();
  List<dynamic> payments = [];
  bool loading = true;
  bool canReview = false;
  String? error;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> review(Map p) async {
    final id = p['id'], proofId = p['proofId'];
    try {
      final res = await ApiService().dio.get<List<int>>(
          '/payments/$id/proof/$proofId',
          options: Options(responseType: ResponseType.bytes));
      if (!mounted) return;
      final bytes = Uint8List.fromList(res.data!);
      final accept = await showDialog<bool>(
          context: context,
          builder: (dialog) => AlertDialog(
                  title: Text('PAY-$id · ${p['currency']} ${p['amount']}'),
                  content: SingleChildScrollView(
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Text(p['user']?['name'] ?? 'Customer'),
                    SizedBox(
                        width: 320,
                        height: 300,
                        child: InteractiveViewer(
                            maxScale: 6, child: Image.memory(bytes))),
                    if (p['status'] == 'PENDING')
                      const Text(
                          'Verify the deposit, reference and amount in your bank account before confirming.'),
                  ])),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(dialog),
                        child: const Text('Close')),
                    if (p['status'] == 'PENDING') ...[
                      TextButton(
                          onPressed: () => Navigator.pop(dialog, false),
                          child: const Text('Reject receipt')),
                      FilledButton(
                          onPressed: () => Navigator.pop(dialog, true),
                          child: const Text('Confirm payment')),
                    ]
                  ]));
      if (accept == null || !mounted) return;
      if (accept) {
        await ApiService().dio.post('/payments/confirm',
            data: {'paymentId': id, 'verifiedProofId': proofId});
      } else {
        await ApiService()
            .dio
            .post('/payments/$id/reject', data: {'proofId': proofId});
      }
      if (mounted) await load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
      }
    }
  }

  Future<void> load() async {
    try {
      final r = await ApiService()
          .dio
          .get(widget.admin ? '/payments' : '/payments/my');
      if (mounted) {
        setState(() {
          payments = (r.data['data'] as List)
              .where((p) =>
                  widget.paymentId == null || p['id'] == widget.paymentId)
              .toList();
          canReview = r.data['canReview'] == true;
          error = null;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => error = 'Could not load payments. Pull to retry.');
      }
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> invoice(int id) async {
    try {
      final r = await ApiService().dio.get('/payments/$id/invoice');
      if (!mounted) return;
      final i = r.data['data'];
      await showDialog(
          context: context,
          builder: (c) => AlertDialog(
                  title: Text('Invoice ${i['invoiceNumber']}'),
                  content: SingleChildScrollView(
                      child: Text(
                          '${i['customer']['name']}\n${i['purpose']}\n${i['currency']} ${i['amount']}\nStatus: ${i['status']}\n\n${i['note']}')),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(c),
                        child: const Text('Close'))
                  ]));
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not load invoice')));
    }
  }

  Future<void> cash(int id) async {
    final confirm = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Record money received'),
                content: const Text(
                    'Confirm only after collecting the full amount in person.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  TextButton(
                      onPressed: () => Navigator.pop(c, true),
                      child: const Text('Money received'))
                ]));
    if (confirm != true) return;
    try {
      await ApiService().dio.post('/payments/confirm',
          data: {'paymentId': id, 'receivedInPerson': true});
      await load();
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not record payment')));
    }
  }

  Future<void> refundCash(dynamic refund) async {
    final reference = TextEditingController();
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Record cash refund'),
                content: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(
                      'Confirm Rs. ${refund['amount']} was returned to the customer.'),
                  TextField(
                      controller: reference,
                      decoration:
                          const InputDecoration(labelText: 'Receipt reference'))
                ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  TextButton(
                      onPressed: () {
                        if (reference.text.trim().isNotEmpty) {
                          Navigator.pop(c, true);
                        }
                      },
                      child: const Text('Money returned'))
                ]));
    if (confirmed == true) {
      try {
        await ApiService().dio.post('/payments/refunds/${refund['id']}/cash',
            data: {
              'returnedInPerson': true,
              'reference': reference.text.trim()
            });
        await load();
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
        }
      }
    }
    reference.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Payments and invoices'), actions: [
        if (widget.admin)
          IconButton(
              tooltip: 'Bank details',
              icon: const Icon(Icons.account_balance_outlined),
              onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                      builder: (_) => const BankSettingsScreen()))),
      ]),
      body: loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: load,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                if (error != null) Text(error!),
                if (payments.isEmpty && error == null)
                  const Text('No payments found.'),
                ...payments.map((p) => Card(
                    child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                  '#${p['id']} · ${p['currency']} ${p['amount']}',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.bold)),
                              Text('${p['purpose']} · ${p['status']}'),
                              if (widget.admin)
                                Text(p['user']?['name'] ?? 'Customer'),
                              if (p['proofId'] != null)
                                Text(p['status'] == 'PENDING'
                                    ? 'Awaiting transfer review'
                                    : 'Bank transfer')
                              else if (p['rejectedAt'] != null &&
                                  p['status'] == 'PENDING')
                                const Text(
                                    'Receipt rejected. Submit a corrected receipt.'),
                              if (p['expiresAt'] != null &&
                                  p['status'] == 'PENDING')
                                Text(
                                    'Pay before ${DateTime.parse(p['expiresAt']).toLocal()}'),
                              ...(p['refunds'] as List? ?? []).map((r) =>
                                  Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                            'Refund: ${r['status']} · Rs. ${r['amount']}'),
                                        if (widget.admin &&
                                            r['providerIntentId'] == null &&
                                            r['status'] != 'REFUNDED')
                                          TextButton(
                                              onPressed: () => refundCash(r),
                                              child: const Text(
                                                  'Record cash returned'))
                                      ])),
                              Wrap(children: [
                                TextButton(
                                    onPressed: () => invoice(p['id']),
                                    child: const Text('Invoice')),
                                if (widget.admin &&
                                    canReview &&
                                    p['proofId'] != null)
                                  TextButton(
                                      onPressed: () => review(p),
                                      child: const Text('View receipt')),
                                if (p['status'] == 'PENDING' &&
                                    p['proofId'] == null)
                                  TextButton(
                                      onPressed: () async {
                                        if (widget.admin) {
                                          await cash(p['id']);
                                        } else {
                                          try {
                                            if (!context.mounted) return;
                                            await PaymentService.checkout(
                                                context, p['id']);
                                          } catch (_) {
                                            if (context.mounted) {
                                              ScaffoldMessenger.of(context)
                                                  .showSnackBar(const SnackBar(
                                                      content: Text(
                                                          'Online payment unavailable. Contact arena staff.')));
                                            }
                                          }
                                        }
                                      },
                                      child: Text(widget.admin
                                          ? 'Record cash'
                                          : 'Bank transfer'))
                              ])
                            ])))),
              ])));
}
