import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_sports_hub/services/api_service.dart';
import 'package:smart_sports_hub/services/payment_service.dart';
import 'package:smart_sports_hub/utils/membership.dart';

void main() {
  setUpAll(() => ApiService().socket.disconnect());
  test('only current memberships show a tier at check-in', () {
    expect(membershipLabel(null), 'No active membership');
    final card = {'tier': 'SILVER', 'isActive': true};
    expect(membershipLabel({'membership': card}), 'SILVER member');
    expect(
        membershipLabel({
          'membership': {...card, 'endDate': '2000-01-01'}
        }),
        'No active membership');
  });

  for (final now in [true, false]) {
    testWidgets('booking clears the stack when paying ${now ? "now" : "later"}',
        (tester) async {
      FlutterSecureStorage.setMockInitialValues({});
      final api = ApiService().dio;
      final mock = InterceptorsWrapper(onRequest: (options, handler) {
        expect(options.path, '/payments/checkout');
        expect(options.data['paymentId'], 7);
        handler.resolve(Response(requestOptions: options, data: {
          'data': {
            'currency': 'PKR',
            'amount': 500,
            'bank': 'Test Bank',
            'title': 'Arena',
            'account': '000'
          }
        }));
      });
      api.interceptors.add(mock);
      addTearDown(() => api.interceptors.remove(mock));
      await tester
          .pumpWidget(const MaterialApp(home: Scaffold(body: Text('Home'))));
      final nav = tester.state<NavigatorState>(find.byType(Navigator));
      nav.push(MaterialPageRoute(
          builder: (_) => const Scaffold(body: Text('Venue'))));
      await tester.pumpAndSettle();
      nav.push(MaterialPageRoute(
          builder: (context) => Scaffold(
              body: TextButton(
                  onPressed: () => PaymentService.afterBooking(
                      context, {'paymentId': 7, 'finalPrice': 500}),
                  child: const Text('Book')))));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Book'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(now ? 'Pay now' : 'Pay later'));
      await tester.pumpAndSettle();
      if (now) {
        expect(find.text('Test Bank'), findsOneWidget);
        String? copied;
        tester.binding.defaultBinaryMessenger
            .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'Clipboard.setData') {
            copied = call.arguments['text'];
          }
          return null;
        });
        addTearDown(() => tester.binding.defaultBinaryMessenger
            .setMockMethodCallHandler(SystemChannels.platform, null));
        await tester.tap(find.byTooltip('Copy account number'));
        await tester.pumpAndSettle();
        expect(copied, '000');
        expect(find.text('Choose receipt'), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();
      }
      expect(find.text('Home'), findsOneWidget);
      expect(nav.canPop(), isFalse);
    });
  }
}
