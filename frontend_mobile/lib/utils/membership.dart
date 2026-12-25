String membershipLabel(Map? user) {
  final card = user?['membership'];
  final end = DateTime.tryParse(card?['endDate'] ?? '');
  if (card?['isActive'] != true ||
      (end != null && !end.isAfter(DateTime.now()))) {
    return 'No active membership';
  }
  return '${card['tier']} member';
}
