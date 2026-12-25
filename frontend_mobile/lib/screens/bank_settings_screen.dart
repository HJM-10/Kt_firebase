import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/api_errors.dart';

class BankSettingsScreen extends StatefulWidget {
  const BankSettingsScreen({super.key});

  @override
  State<BankSettingsScreen> createState() => _BankSettingsState();
}

class _BankSettingsState extends State<BankSettingsScreen> {
  static const labels = {
    'bank': 'Bank name',
    'title': 'Account title',
    'account': 'Account number or IBAN',
  };
  final form = GlobalKey<FormState>();
  final values = <String, String>{};
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() => error = null);
    try {
      final result = await ApiService().dio.get('/payments/bank');
      if (mounted) {
        setState(
            () => values.addAll(Map<String, String>.from(result.data['data'])));
      }
    } catch (e) {
      if (mounted) setState(() => error = apiErrorMessage(e));
    }
  }

  Future<void> save() async {
    if (!form.currentState!.validate()) return;
    form.currentState!.save();
    setState(() => busy = true);
    try {
      await ApiService().dio.put('/payments/bank', data: values);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Bank details saved')));
      Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      setState(() => busy = false);
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Bank details')),
        body: Form(
            key: form,
            child: ListView(padding: const EdgeInsets.all(20), children: [
              if (error != null) ...[
                Text(error!),
                TextButton(onPressed: load, child: const Text('Retry')),
              ] else if (values.isEmpty)
                const Center(child: CircularProgressIndicator())
              else ...[
                const Text(
                    'Customers will see these details at checkout. Check the account number before saving.'),
                for (final field in labels.entries)
                  Padding(
                      padding: const EdgeInsets.only(top: 20),
                      child: TextFormField(
                        enabled: !busy,
                        initialValue: values[field.key],
                        decoration: InputDecoration(labelText: field.value),
                        maxLength: field.key == 'account' ? 64 : 191,
                        validator: (v) =>
                            v == null || v.trim().isEmpty ? 'Required' : null,
                        onSaved: (v) => values[field.key] = v!.trim(),
                      )),
                FilledButton(
                    onPressed: busy ? null : save,
                    child: const Text('Save bank details')),
              ]
            ])),
      );
}
